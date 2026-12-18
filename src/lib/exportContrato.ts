import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { MARCADOR_QUEBRA_PAGINA } from "@/lib/recibos";
import {
  Document,
  Packer,
  Paragraph,
  TextRun as DocxTextRun,
  ImageRun,
  Header,
  Table,
  TableRow,
  TableCell,
  WidthType,
  VerticalAlign,
  BorderStyle,
  AlignmentType,
  HorizontalPositionAlign,
  VerticalPositionAlign,
  HorizontalPositionRelativeFrom,
  VerticalPositionRelativeFrom,
  TextWrappingType,
  TextWrappingSide,
  PageBreak,
  PageOrientation,
  ExternalHyperlink,
} from "docx";
import { parseClauseHtml, runsToPlainText, type Align, type ContentBlock, type ParagraphBlock, type TableBlock, type TableCell as ClauseTableCell, type TextRun } from "@/lib/richText";
import { linhasCabecalho, type CabecalhoDocumento } from "@/lib/contratoDocumento";

const COR_TEXTO_PADRAO: [number, number, number] = [23, 32, 28];

function hexParaRgb(hex: string): [number, number, number] {
  const n = parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Escolhe texto branco ou escuro conforme o brilho do fundo, para manter legibilidade. */
function corContrastante(hexFundo: string): [number, number, number] {
  const [r, g, b] = hexParaRgb(hexFundo);
  const luminancia = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminancia < 0.55 ? [255, 255, 255] : COR_TEXTO_PADRAO;
}

/** Se todas as runs com texto da célula compartilham a mesma cor explícita, retorna ela. */
function corComumDaCelula(celula: ClauseTableCell): string | undefined {
  const cores = new Set(celula.runs.filter((r) => r.text.trim() !== "").map((r) => r.color).filter((c): c is string => !!c));
  return cores.size === 1 ? [...cores][0] : undefined;
}

const PAGE_W_PX = 794; // A4 a 96dpi
const PAGE_H_PX = 1123;

// Margens padrão (petição/contrato): superior e esquerda 3cm, inferior e direita 2cm.
const MARGIN_TOP_MM = 30;
const MARGIN_LEFT_MM = 30;
const MARGIN_BOTTOM_MM = 20;
const MARGIN_RIGHT_MM = 20;
const MM_PER_TWIP = 25.4 / 1440;
const MARGIN_TOP_TWIP = Math.round(MARGIN_TOP_MM / MM_PER_TWIP);
const MARGIN_LEFT_TWIP = Math.round(MARGIN_LEFT_MM / MM_PER_TWIP);
const MARGIN_BOTTOM_TWIP = Math.round(MARGIN_BOTTOM_MM / MM_PER_TWIP);
const MARGIN_RIGHT_TWIP = Math.round(MARGIN_RIGHT_MM / MM_PER_TWIP);

/**
 * Niveis de ajuste para evitar que uma sobra pequena de conteudo (tipicamente as
 * assinaturas) fique orfa sozinha na ultima pagina. Cada nivel aperta um pouco mais
 * o espacamento/margens antes de mexer no tamanho da fonte.
 */
interface NivelAjustePdf {
  fonte: number;
  espacamento: number;
  margemTopo: number;
  margemBaixo: number;
  margemEsquerda: number;
  margemDireita: number;
}

export type Orientacao = "retrato" | "paisagem";

export interface OpcoesDocumento {
  letterheadDataUrl?: string | null;
  cabecalho?: CabecalhoDocumento;
  /** Paisagem: o papel timbrado precisa vir já convertido por timbradoParaPaisagem. */
  orientacao?: Orientacao;
}

const NIVEIS_AJUSTE_PDF: NivelAjustePdf[] = [
  { fonte: 10, espacamento: 1.5, margemTopo: 30, margemBaixo: 20, margemEsquerda: 30, margemDireita: 20 },
  { fonte: 10, espacamento: 1.35, margemTopo: 27, margemBaixo: 18, margemEsquerda: 27, margemDireita: 18 },
  { fonte: 9.5, espacamento: 1.25, margemTopo: 24, margemBaixo: 16, margemEsquerda: 24, margemDireita: 16 },
  { fonte: 9, espacamento: 1.15, margemTopo: 20, margemBaixo: 14, margemEsquerda: 20, margemDireita: 14 },
];

/** Quantas linhas de sobra na ultima pagina ainda contam como "orfa" (poucas linhas isoladas). */
const LIMITE_LINHAS_ORFA = 6;

function nomeArquivo(numeroContrato: string | null | undefined, extensao: string) {
  const base = numeroContrato ? `contrato-${numeroContrato.replace("/", "-")}` : "contrato";
  return `${base}.${extensao}`;
}

interface Word {
  text: string;
  bold: boolean;
  italic: boolean;
  color?: string;
  brk?: boolean;
  link?: string; // endereço completo, mesmo quando o texto é só um pedaço dele
}

const COR_LINK = "1D4ED8";

function fontFor(bold: boolean, italic: boolean) {
  if (bold && italic) return "bolditalic";
  if (bold) return "bold";
  if (italic) return "italic";
  return "normal";
}

function tokenizeRuns(runs: TextRun[]): Word[] {
  const palavras: Word[] = [];
  for (const run of runs) {
    if (run.text === "\n") {
      palavras.push({ text: "", bold: false, italic: false, brk: true });
      continue;
    }
    for (const parte of run.text.split(" ").filter((p) => p.length > 0)) {
      const link = /^https?:\/\//.test(parte) ? parte : undefined;
      palavras.push({ text: parte, bold: !!run.bold, italic: !!run.italic, color: link ? COR_LINK : run.color, link });
    }
  }
  return palavras;
}

function quebrarEmLinhas(doc: jsPDF, palavras: Word[], larguraMax: number): Word[][] {
  const linhas: Word[][] = [];
  let atual: Word[] = [];
  let larguraAtual = 0;
  for (const palavra of palavras) {
    if (palavra.brk) {
      linhas.push(atual);
      atual = [];
      larguraAtual = 0;
      continue;
    }
    doc.setFont("helvetica", fontFor(palavra.bold, palavra.italic));
    const largura = doc.getTextWidth(palavra.text);
    const espaco = doc.getTextWidth(" ");
    const espacoExtra = atual.length > 0 ? espaco : 0;
    if (largura > larguraMax) {
      // Palavra maior que a linha (ex.: link comprido): preenche a linha atual e continua nas seguintes.
      let resto = palavra.text;
      while (resto) {
        const livre = larguraMax - larguraAtual - (atual.length > 0 ? espaco : 0);
        let n = resto.length;
        while (n > 0 && doc.getTextWidth(resto.slice(0, n)) > livre) n--;
        if (n === 0 && atual.length === 0) n = 1;
        if (n > 0) {
          const pedaco = resto.slice(0, n);
          larguraAtual += (atual.length > 0 ? espaco : 0) + doc.getTextWidth(pedaco);
          atual.push({ ...palavra, text: pedaco });
          resto = resto.slice(n);
        }
        if (resto) {
          linhas.push(atual);
          atual = [];
          larguraAtual = 0;
        }
      }
      continue;
    }
    if (atual.length > 0 && larguraAtual + espacoExtra + largura > larguraMax) {
      linhas.push(atual);
      atual = [palavra];
      larguraAtual = largura;
    } else {
      atual.push(palavra);
      larguraAtual += espacoExtra + largura;
    }
  }
  linhas.push(atual);
  return linhas;
}

function desenharLinhaComEstilo(doc: jsPDF, linha: Word[], x: number, y: number, larguraAlvo: number, align: Align, ultimaLinha: boolean) {
  if (linha.length === 0) return;
  const larguras = linha.map((w) => {
    doc.setFont("helvetica", fontFor(w.bold, w.italic));
    return doc.getTextWidth(w.text);
  });
  const espaco = doc.getTextWidth(" ");
  const larguraNatural = larguras.reduce((s, l) => s + l, 0) + espaco * (linha.length - 1);

  let cursorX = x;
  let gap = espaco;
  if (align === "center") cursorX = x + (larguraAlvo - larguraNatural) / 2;
  else if (align === "right") cursorX = x + larguraAlvo - larguraNatural;
  else if (align === "justify" && !ultimaLinha && linha.length > 1) {
    gap = espaco + Math.max(0, larguraAlvo - larguraNatural) / (linha.length - 1);
  }

  linha.forEach((palavra, idx) => {
    doc.setFont("helvetica", fontFor(palavra.bold, palavra.italic));
    doc.setTextColor(...(palavra.color ? hexParaRgb(palavra.color) : COR_TEXTO_PADRAO));
    doc.text(palavra.text, cursorX, y);
    if (palavra.link) {
      const altura = doc.getFontSize() * 0.3528;
      doc.link(cursorX, y - altura, larguras[idx], altura * 1.25, { url: palavra.link });
    }
    cursorX += larguras[idx] + gap;
  });
  doc.setTextColor(...COR_TEXTO_PADRAO);
}

interface ResultadoLayoutPdf {
  doc: jsPDF;
  paginas: number;
  linhasUltimaPagina: number;
}

/** Parágrafo só com o marcador de quebra de página (usado para gerar vários recibos num PDF). */
function ehQuebraDePagina(block: ContentBlock) {
  return block.type !== "table" && block.runs.map((r) => r.text).join("").trim() === MARCADOR_QUEBRA_PAGINA;
}

function criarDocumentoPDF(
  conteudo: string,
  opts: OpcoesDocumento,
  nivel = 0
): ResultadoLayoutPdf {
  const ajuste = NIVEIS_AJUSTE_PDF[nivel];
  const marginTop = ajuste.margemTopo;
  const marginLeft = ajuste.margemEsquerda;
  const marginBottom = ajuste.margemBaixo;
  const marginRight = ajuste.margemDireita;

  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: opts.orientacao === "paisagem" ? "landscape" : "portrait" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - marginLeft - marginRight;
  const fontSize = ajuste.fonte; // pt
  const lineHeight = fontSize * 0.3528 * ajuste.espacamento;

  /** Desenha o papel timbrado e o cabecalho (numero/data/tipo) — repetido em toda pagina, como um cabecalho de verdade. */
  function drawPageChrome(): number {
    if (opts.letterheadDataUrl) {
      doc.addImage(opts.letterheadDataUrl, "PNG", 0, 0, pageWidth, pageHeight);
    }
    let topoConteudo = marginTop;
    if (opts.cabecalho) {
      let yCabecalho = marginTop;
      doc.setFontSize(9);
      doc.setFont("helvetica", "normal");
      for (const linha of linhasCabecalho(opts.cabecalho)) {
        doc.text(linha, pageWidth - marginRight, yCabecalho, { align: "right" });
        yCabecalho += lineHeight * 0.85;
      }
      yCabecalho += lineHeight * 0.5;
      doc.setFontSize(fontSize);
      doc.setFont("helvetica", "normal");
      topoConteudo = yCabecalho;
    }
    return topoConteudo;
  }

  let y = drawPageChrome();
  const topoConteudoPadrao = y;
  // Conta linhas com TEXTO DE VERDADE na ultima pagina (nao so o quanto o "y" avancou) — um
  // paragrafo em branco (comum antes/entre blocos de assinatura) nao deve contar como
  // "conteudo", senao uma pagina quase vazia mas com bastante espaco em branco passaria
  // despercebida como se estivesse cheia.
  let linhasReaisUltimaPagina = 0;

  function ensureSpace(neededHeight: number) {
    if (y + neededHeight > pageHeight - marginBottom) {
      doc.addPage();
      y = drawPageChrome();
      linhasReaisUltimaPagina = 0;
    }
  }

  doc.setFontSize(fontSize);

  function desenharParagrafo(block: ParagraphBlock) {
    const palavras = tokenizeRuns(block.runs);
    if (palavras.length === 0) {
      ensureSpace(lineHeight);
      y += lineHeight;
      return;
    }
    const linhas = quebrarEmLinhas(doc, palavras, contentWidth);
    linhas.forEach((linha, idx) => {
      ensureSpace(lineHeight);
      desenharLinhaComEstilo(doc, linha, marginLeft, y, contentWidth, block.align, idx === linhas.length - 1);
      y += lineHeight;
      linhasReaisUltimaPagina++;
    });
    doc.setFont("helvetica", "normal");
  }

  function desenharTabela(block: TableBlock) {
    let paginasAntes = doc.getNumberOfPages();
    // Tabelas largas (relatórios) usam letra e margem interna menores para caber na página.
    const compacta = Math.max(...block.rows.map((row) => row.length)) > 5;
    autoTable(doc, {
      startY: y,
      margin: { left: marginLeft, right: marginRight, bottom: marginBottom, top: topoConteudoPadrao },
      body: block.rows.map((row) => row.map((celula) => runsToPlainText(celula.runs))),
      theme: "grid",
      styles: {
        fontSize: compacta ? 8 : 9,
        cellPadding: compacta ? { top: 2, right: 1.2, bottom: 2, left: 1.2 } : { top: 3, right: 3.5, bottom: 3, left: 3.5 },
        lineColor: [148, 163, 184],
        lineWidth: 0.2,
        textColor: COR_TEXTO_PADRAO,
        valign: "middle",
      },
      columnStyles: larguraDasColunas(block, contentWidth),
      willDrawPage: () => {
        // Só redesenha o timbrado/cabeçalho quando a tabela realmente abre uma página nova —
        // redesenhar na página atual apagaria (por cima) o conteúdo que já tinha sido escrito ali.
        const paginasAgora = doc.getNumberOfPages();
        if (paginasAgora > paginasAntes) {
          drawPageChrome();
          paginasAntes = paginasAgora;
          linhasReaisUltimaPagina = 0;
        }
      },
      didParseCell: (data) => {
        const celula = block.rows[data.row.index]?.[data.column.index];
        if (!celula) return;
        const corExplicita = corComumDaCelula(celula);
        if (celula.background) {
          data.cell.styles.fillColor = hexParaRgb(celula.background);
          data.cell.styles.textColor = corExplicita ? hexParaRgb(corExplicita) : corContrastante(celula.background);
        } else if (corExplicita) {
          data.cell.styles.textColor = hexParaRgb(corExplicita);
        }
        if (celula.runs.length > 0 && celula.runs.every((r) => r.text.trim() === "" || r.bold)) {
          data.cell.styles.fontStyle = "bold";
        }
        if (celula.align) data.cell.styles.halign = celula.align;
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = (doc as any).lastAutoTable.finalY + lineHeight * 0.6;
    // Tabela conta como conteudo "de verdade" (nao e espaco em branco) — soma as linhas dela.
    linhasReaisUltimaPagina += block.rows.length;
  }

  const blocks: ContentBlock[] = parseClauseHtml(conteudo);
  for (const block of blocks) {
    if (block.type === "table") desenharTabela(block);
    else if (ehQuebraDePagina(block)) {
      doc.addPage();
      y = drawPageChrome();
      linhasReaisUltimaPagina = 0;
    } else desenharParagrafo(block);
  }

  return { doc, paginas: doc.getNumberOfPages(), linhasUltimaPagina: linhasReaisUltimaPagina };
}

/**
 * Gera o PDF tentando evitar que sobre pouca coisa (tipicamente as assinaturas) sozinha
 * numa ultima pagina: se a primeira tentativa deixar uma "sobra orfa", tenta de novo com
 * espacamento/margens (e por ultimo fonte) um pouco menores, ate caber ou esgotar os niveis.
 */
function gerarPdfComAjusteDeOrfa(
  conteudo: string,
  opts: OpcoesDocumento
): jsPDF {
  const tentativas: ResultadoLayoutPdf[] = [];
  for (let nivel = 0; nivel < NIVEIS_AJUSTE_PDF.length; nivel++) {
    const resultado = criarDocumentoPDF(conteudo, opts, nivel);
    if (resultado.paginas <= 1 || resultado.linhasUltimaPagina > LIMITE_LINHAS_ORFA) return resultado.doc;
    tentativas.push(resultado);
  }
  // Nenhum nivel resolveu de vez: fica com quem tiver menos paginas e, empatando, mais linhas na ultima.
  tentativas.sort((a, b) => a.paginas - b.paginas || b.linhasUltimaPagina - a.linhasUltimaPagina);
  return tentativas[0].doc;
}

export function exportContratoPDF(
  conteudo: string,
  opts: { numeroContrato?: string | null; letterheadDataUrl?: string | null; cabecalho?: CabecalhoDocumento }
) {
  downloadBlob(gerarContratoPdfBlob(conteudo, opts), nomeArquivo(opts.numeroContrato, "pdf"));
}

export function gerarContratoPdfBlob(
  conteudo: string,
  opts: OpcoesDocumento
): Blob {
  return gerarPdfComAjusteDeOrfa(conteudo, opts).output("blob");
}

/** Gera o mesmo PDF em base64 (sem disparar download) — usado para enviar para assinatura digital. */
export function gerarContratoPdfBase64(
  conteudo: string,
  opts: OpcoesDocumento
): string {
  const doc = gerarPdfComAjusteDeOrfa(conteudo, opts);
  const dataUri = doc.output("datauristring");
  return dataUri.slice(dataUri.indexOf(",") + 1);
}

/**
 * O papel timbrado é uma imagem em pé (A4 retrato). Para a paisagem, aproveita só a faixa de
 * cima e a de baixo (o que fica fora das margens do texto), no mesmo tamanho, centralizadas, e
 * prolonga a borda de cada faixa até as laterais — sem esticar nem deformar o logo.
 */
export async function timbradoParaPaisagem(dataUrl: string): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Não foi possível ler o papel timbrado."));
    el.src = dataUrl;
  });
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const pxPorMm = W / 210;
  const largura = Math.round(297 * pxPorMm);
  const altura = Math.round(210 * pxPorMm);
  const faixaTopo = Math.min(Math.round((NIVEIS_AJUSTE_PDF[0].margemTopo - 2) * pxPorMm), Math.round(H * 0.3));
  const faixaBaixo = Math.min(Math.round((NIVEIS_AJUSTE_PDF[0].margemBaixo - 2) * pxPorMm), Math.round(H * 0.2));
  const deslocamento = Math.round((largura - W) / 2);

  const canvas = document.createElement("canvas");
  canvas.width = largura;
  canvas.height = altura;
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, largura, altura);

  const faixas = [
    { origemY: 0, alturaFaixa: faixaTopo, destinoY: 0 },
    { origemY: H - faixaBaixo, alturaFaixa: faixaBaixo, destinoY: altura - faixaBaixo },
  ];
  for (const { origemY, alturaFaixa, destinoY } of faixas) {
    if (alturaFaixa <= 0) continue;
    ctx.drawImage(img, 0, origemY, W, alturaFaixa, deslocamento, destinoY, W, alturaFaixa);
    // Prolonga a primeira e a última coluna de pixels até as bordas da página.
    ctx.drawImage(img, 0, origemY, 1, alturaFaixa, 0, destinoY, deslocamento, alturaFaixa);
    ctx.drawImage(img, W - 1, origemY, 1, alturaFaixa, deslocamento + W, destinoY, largura - deslocamento - W, alturaFaixa);
  }
  return canvas.toDataURL("image/png");
}

async function letterheadImageRun(letterheadDataUrl: string, paisagem = false): Promise<ImageRun> {
  const base64 = letterheadDataUrl.slice(letterheadDataUrl.indexOf(",") + 1);
  return new ImageRun({
    type: "png",
    data: base64,
    transformation: paisagem ? { width: PAGE_H_PX, height: PAGE_W_PX } : { width: PAGE_W_PX, height: PAGE_H_PX },
    floating: {
      horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, align: HorizontalPositionAlign.CENTER },
      verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, align: VerticalPositionAlign.TOP },
      wrap: { type: TextWrappingType.NONE, side: TextWrappingSide.BOTH_SIDES },
      behindDocument: true,
      layoutInCell: false,
      allowOverlap: true,
    },
  });
}

const LINE_1_5 = { line: 360, lineRule: "auto" as const }; // 360/240 = 1,5

const TABLE_BORDERS = {
  top: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" },
  left: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" },
  right: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" },
  insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" },
};

function mapAlignDocx(align: Align) {
  if (align === "center") return AlignmentType.CENTER;
  if (align === "right") return AlignmentType.RIGHT;
  if (align === "justify") return AlignmentType.JUSTIFIED;
  return AlignmentType.LEFT;
}

function runsToDocxRuns(runs: TextRun[]): (DocxTextRun | ExternalHyperlink)[] {
  const out: (DocxTextRun | ExternalHyperlink)[] = [];
  for (const run of runs) {
    if (run.text === "\n") {
      out.push(new DocxTextRun({ text: "", break: 1 }));
      continue;
    }
    for (const parte of run.text.split(/(https?:\/\/\S+)/).filter((p) => p !== "")) {
      const ehLink = /^https?:\/\//.test(parte);
      const texto = new DocxTextRun({ text: parte, bold: run.bold, italics: run.italic, color: ehLink ? COR_LINK : run.color });
      out.push(ehLink ? new ExternalHyperlink({ link: parte, children: [texto] }) : texto);
    }
  }
  return out;
}

function paragraphFromBlock(block: ParagraphBlock, opcoes?: { keepNext?: boolean; keepLines?: boolean }): Paragraph {
  return new Paragraph({
    alignment: mapAlignDocx(block.align),
    children: runsToDocxRuns(block.runs),
    spacing: { after: 100, ...LINE_1_5 },
    keepNext: opcoes?.keepNext,
    keepLines: opcoes?.keepLines,
  });
}

/**
 * Converte as larguras em % declaradas nas células (primeira linha manda) para a
 * largura em mm que o autotable espera. Sem larguras declaradas, deixa o
 * autotable distribuir sozinho.
 */
function larguraDasColunas(block: TableBlock, contentWidth: number): Record<number, { cellWidth: number }> {
  const primeira = block.rows[0] ?? [];
  const estilos: Record<number, { cellWidth: number }> = {};
  primeira.forEach((celula, indice) => {
    if (celula.width) estilos[indice] = { cellWidth: (contentWidth * celula.width) / 100 };
  });
  return estilos;
}

/** Quantos parágrafos finais tratar como um bloco só (tipicamente onde ficam as assinaturas), pra evitar que o Word os separe de forma feia entre páginas. */
const PARAGRAFOS_FINAIS_UNIDOS = 4;

function tableFromBlock(block: TableBlock): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: TABLE_BORDERS,
    rows: block.rows.map(
      (row) =>
        new TableRow({
          children: row.map(
            (celula) =>
              new TableCell({
                shading: celula.background ? { fill: celula.background } : undefined,
                width: celula.width ? { size: celula.width, type: WidthType.PERCENTAGE } : undefined,
                verticalAlign: VerticalAlign.CENTER,
                margins: { top: 60, bottom: 60, left: 100, right: 100 },
                children: [
                  new Paragraph({
                    alignment: celula.align ? mapAlignDocx(celula.align) : undefined,
                    children: runsToDocxRuns(celula.runs),
                  }),
                ],
              })
          ),
        })
    ),
  });
}

export async function exportContratoDocx(
  conteudo: string,
  opts: { numeroContrato?: string | null; letterheadDataUrl?: string | null; cabecalho?: CabecalhoDocumento }
) {
  downloadBlob(await gerarContratoDocxBlob(conteudo, opts), nomeArquivo(opts.numeroContrato, "docx"));
}

export async function gerarContratoDocxBlob(
  conteudo: string,
  opts: OpcoesDocumento
) {
  const children: (Paragraph | Table)[] = [];

  const blocks = parseClauseHtml(conteudo);
  const indicesParagrafo = blocks.map((b, i) => (b.type === "paragraph" ? i : -1)).filter((i) => i >= 0);
  const indicesFinais = new Set(indicesParagrafo.slice(-PARAGRAFOS_FINAIS_UNIDOS));
  const ultimoIndiceParagrafo = indicesParagrafo[indicesParagrafo.length - 1];

  blocks.forEach((block, i) => {
    if (block.type === "table") {
      children.push(tableFromBlock(block));
      return;
    }
    if (ehQuebraDePagina(block)) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
      return;
    }
    // Os ultimos paragrafos (normalmente onde ficam as assinaturas) sao marcados pra ficarem
    // juntos: "keepLines" evita quebrar um deles ao meio, e "keepNext" gruda cada um ao
    // seguinte, entao o Word so quebra a pagina antes desse bloco inteiro, nunca no meio dele.
    const noBlocoFinal = indicesFinais.has(i);
    children.push(paragraphFromBlock(block, { keepLines: noBlocoFinal, keepNext: noBlocoFinal && i !== ultimoIndiceParagrafo }));
  });

  const headerChildren: Paragraph[] = [];
  if (opts.letterheadDataUrl) {
    headerChildren.push(new Paragraph({ children: [await letterheadImageRun(opts.letterheadDataUrl, opts.orientacao === "paisagem")] }));
  }
  if (opts.cabecalho) {
    for (const linha of linhasCabecalho(opts.cabecalho)) {
      headerChildren.push(new Paragraph({ alignment: AlignmentType.RIGHT, children: [new DocxTextRun(linha)], spacing: { after: 40 } }));
    }
  }
  const header = headerChildren.length > 0 ? new Header({ children: headerChildren }) : undefined;

  const doc = new Document({
    sections: [
      {
        headers: header ? { default: header } : undefined,
        properties: {
          page: {
            ...(opts.orientacao === "paisagem" ? { size: { orientation: PageOrientation.LANDSCAPE } } : {}),
            margin: { top: MARGIN_TOP_TWIP, bottom: MARGIN_BOTTOM_TWIP, left: MARGIN_LEFT_TWIP, right: MARGIN_RIGHT_TWIP },
          },
        },
        children,
      },
    ],
  });

  return Packer.toBlob(doc);
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}
