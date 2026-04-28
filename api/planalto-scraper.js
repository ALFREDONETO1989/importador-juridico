import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { url, fonte } = req.body;

  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'URL inválida ou ausente.' });
  }

  try {
    // Preferir automaticamente a versão "compilada" do Planalto (redação vigente, sem duplicação)
    // Ex: del5452.htm → del5452compilado.htm
    let urlFinal = url.trim();
    if (!urlFinal.includes('compilado') && urlFinal.match(/\.(htm|html)$/i)) {
      const compiladoUrl = urlFinal.replace(/\.htm(l?)$/i, 'compilado.htm$1');
      try {
        const testResp = await fetch(compiladoUrl, {
          method: 'HEAD',
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36' }
        });
        if (testResp.ok) {
          urlFinal = compiladoUrl;
          console.log(`Usando versão compilada: ${compiladoUrl}`);
        }
      } catch (_) { /* mantém URL original se compilada não existir */ }
    }

    const response = await fetch(urlFinal, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      }
    });
    if (!response.ok) {
      throw new Error(`Falha ao acessar o site oficial do Planalto (Status: ${response.status})`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    let html = iconv.decode(buffer, 'iso-8859-1');
    const $ = cheerio.load(html);

    // Remover APENAS textos riscados (redações anteriores revogadas).
    // NÃO remover artigos com nota "(Revogado)" — eles devem ser incluídos com essa informação.
    // NÃO remover .vetado — precisamos preservar a marcação para diferenciar veto
    // TOTAL (artigo inteiro vetado) de veto PARCIAL (apenas inciso/parágrafo/alínea vetado).
    // Em vez de remover, normalizamos para inserir um marcador "(VETADO)" inline.
    $('strike, del, s').remove();
    $('[style*="line-through"]').remove();
    $('.vetado').each(function () {
      const t = $(this).text().trim();
      // Se a classe .vetado contém apenas o marcador "(VETADO)" ou texto curto,
      // mantemos o texto original. Se está vazio, injetamos o marcador.
      if (!t || !/vetad/i.test(t)) {
        $(this).text('(VETADO)');
      }
    });

    // DICA VITAL: O Planalto usa tags de formatação no meio da numeração.
    // Ex: Art. 1<sup><u>o</u></sup> Toda pessoa...
    // Se extrairmos o texto diretamente, o Cheerio insere quebras de linha entre as tags!
    // Para corrigir, transformamos todas tags inlines em texto puro antes de extrair.
    $('sup, sub, u, b, i, strong, em, font, span, a').each(function() {
      $(this).replaceWith($(this).text());
    });

    // Extrair texto limpo do body
    let cleanText = $('body').text();
    cleanText = cleanText
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/\t/g, ' ')
      .replace(/\n\s*\n/g, '\n')
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 0);

    const artigosLivres = [];
    let artigoAtual = null;

    // Regex: detecta início de artigo (incluindo "Artigo único" e "Art. único")
    const artStartRegex = /^(?:Art\.|Artigo)\s*(?:único|[\d.]+)\s*(?:[ºo°]\s*)?(?:-\s*)?[A-Z]?\s*[\.\-–]?\s/i;

    // Regex para extrair a referência canônica
    const refExtractRegex = /^(?:Art\.|Artigo)\s*(único|[\d.]+)\s*(?:[ºo°]\s*)?(?:[-–]\s*([A-Z]))?/i;

    // Captura preâmbulo antes do primeiro artigo
    let preambulo = [];
    let preambuloClosed = false;

    // Regex que indica início de SUB-DISPOSITIVO (parágrafo, inciso, alínea, item)
    // — Veto nessas linhas é PARCIAL, não revoga o artigo inteiro.
    const subDispositivoRegex = /^(?:§|Parágrafo\s+único|Parágrafo\s+\d|[IVXLCDM]+\s*[-–.)]|[a-z]\s*[).]\s|[0-9]+\s*[).]\s)/i;

    // Regex de presença de veto/revogação
    const vetoRegex = /\(\s*vetad[oa]s?\s*(?:pelo[s]?|por)?[^)]*\)|^\(vetado\)$|\(vetado\)/i;
    const revogadoRegex = /\(\s*revogad[oa]s?\s*(?:pelo[s]?|por)?[^)]*\)|^\(revogado\)$|\(revogado\)/i;

    /**
     * Classifica uma linha como VETO/REVOGAÇÃO e determina o ESCOPO:
     *   'total'   → o artigo inteiro foi vetado/revogado
     *   'parcial' → apenas um sub-dispositivo (§, inciso, alínea) foi vetado/revogado
     *   null      → linha normal sem veto
     */
    function classificarVeto(linha, eCaput) {
      const temVeto = vetoRegex.test(linha) || revogadoRegex.test(linha);
      if (!temVeto) return null;

      // Se começa com sub-dispositivo, é veto PARCIAL (§ 2º (VETADO), I - (VETADO), etc.)
      if (subDispositivoRegex.test(linha)) {
        return 'parcial';
      }

      // Se é o caput (primeira linha do artigo) e o texto substantivo é apenas o veto
      // Ex: "Art. 5 (VETADO)" → a parte após Art. X é somente "(VETADO)"
      if (eCaput) {
        // Remove a identificação "Art. X" do início e verifica se só sobra o veto
        const semArt = linha.replace(/^(?:Art\.|Artigo)\s*[\d.]+\s*(?:[ºo°º]\s*)?(?:[-–]\s*[A-Z]?\s*)?[.\s]*/i, '').trim();
        if (/^\(?\s*(?:vetad[oa]s?|revogad[oa]s?|suprimid[oa]s?)\s*(?:pelo[s]?[^)]*)?\.?\)?$/i.test(semArt)) {
          return 'total';
        }
      }

      // Linha curta de follow-up logo após o caput (linha de corpo) sem prefixo de sub-dispositivo
      // Ex: após Art. 5, aparece isolado "(Vetado pela Lei nº 14.000/2021)"
      const somenteVeto = /^\(?\s*(?:vetad[oa]s?|revogad[oa]s?|suprimid[oa]s?)\s*(?:pela?s?\s+[^)]+)?\s*\.?\)?$/i.test(linha.trim());
      if (somenteVeto) return 'total';

      // Nos demais casos (veto no meio do texto de corpo), trata como parcial
      return 'parcial';
    }

    for (let i = 0; i < cleanText.length; i++) {
      const linha = cleanText[i];

      // Ignorar linhas de pura navegação/spam curto (ex: "Voltar", "Topo")
      if (linha.length < 3) continue;

      if (!preambuloClosed && !artStartRegex.test(linha)) {
        // Acumula linhas do preâmbulo (texto antes do Art. 1)
        if (linha.length > 20) preambulo.push(linha);
        continue;
      }

      if (artStartRegex.test(linha)) {
        // Fecha o preâmbulo e cria um registro para ele (se houver)
        if (!preambuloClosed && preambulo.length > 0) {
          preambuloClosed = true;
          artigosLivres.push({
            titulo: `PREÂMBULO - ${fonte || 'Governo Federal'}`,
            referencia: 'PREÂMBULO',
            texto: preambulo.join('\n'),
            tags: [fonte || 'Gov/Planalto', 'PREÂMBULO'],
            status: 'vigente',
            tese_ataque: '',
            tese_defesa: ''
          });
        }
        preambuloClosed = true;

        // Salva artigo anterior
        if (artigoAtual) {
          artigosLivres.push(artigoAtual);
        }

        // Extrai referência canônica com sufixo de letra
        const m = linha.match(refExtractRegex);
        let referencia = 'ARTIGO';
        if (m) {
          const num = m[1].toLowerCase() === 'único' ? 'ÚNICO' : m[1];
          const letra = m[2] ? `-${m[2].toUpperCase()}` : '';
          referencia = `ART. ${num}${letra}`;
        }

        // Detecta veto/revogação NO CAPUT
        const escopoCaput = classificarVeto(linha, true);
        const statusArt = (escopoCaput === 'total') ? 'vetado' : 'vigente';
        const tagsBase = [fonte || 'Gov/Planalto'];
        if (escopoCaput === 'total') tagsBase.push('VETADO_TOTAL');

        artigoAtual = {
          titulo: `${referencia} - ${fonte || "Governo Federal"}`,
          referencia: referencia,
          texto: linha,
          tags: tagsBase,
          status: statusArt,
          tese_ataque: '',
          tese_defesa: ''
        };

      } else if (artigoAtual) {
        // Verifica veto em linha de corpo do artigo
        const escopoCorpo = classificarVeto(linha, false);

        if (escopoCorpo === 'total') {
          // Linha standalone de revogação/veto sem prefixo de sub-dispositivo
          // → revoga o artigo inteiro
          artigoAtual.status = 'vetado';
          if (!artigoAtual.tags.includes('VETADO_TOTAL')) artigoAtual.tags.push('VETADO_TOTAL');
          artigoAtual.texto += '\n' + linha;
          continue;
        }

        if (escopoCorpo === 'parcial') {
          // Parágrafo, inciso ou alínea específico vetado — artigo CONTINUA VIGENTE
          // mas registramos a informação do veto parcial
          if (!artigoAtual.tags.includes('TEM_VETO_PARCIAL')) {
            artigoAtual.tags.push('TEM_VETO_PARCIAL');
          }
          artigoAtual.texto += '\n' + linha;
          continue;
        }

        // Revogação expressa sem veto (ex: "(Revogado pela Lei nº X)")
        if (/\(revogado|suprimido\)/i.test(linha) && linha.length < 80 && !subDispositivoRegex.test(linha)) {
          artigoAtual.status = 'revogado';
          artigoAtual.texto += '\n' + linha;
          continue;
        }

        // Anexa incisos (I, II, III...), alíneas (a), b)), parágrafos (§), parágrafo único
        const isConteudo = (
          linha.startsWith('§') ||
          linha.startsWith('Parágrafo') ||
          /^[IVXLCDM]+\s*[-–.)]/i.test(linha) ||    // incisos romanos
          /^[a-z]\s*[).]/i.test(linha) ||             // alíneas minúsculas
          /^\d+\s*[).]/i.test(linha) ||               // itens numéricos
          linha.length > 25                             // qualquer parágrafo longo
        );

        if (isConteudo) {
          artigoAtual.texto += '\n' + linha;
        }
      }
    }

    // Não esquecer o último artigo
    if (artigoAtual) {
      artigosLivres.push(artigoAtual);
    }

    if (artigosLivres.length === 0) {
      throw new Error("Nenhum 'Artigo' (Art.) foi detectado no link fornecido. Verifique se é uma lei padrão.");
    }

    return res.status(200).json({
      artigos: artigosLivres,
      total: artigosLivres.length,
      urlUsada: urlFinal
    });

  } catch (error) {
    console.error('Planalto Scraper Error:', error);
    res.status(500).json({ error: error.message });
  }
}
