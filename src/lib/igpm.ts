import { formatBRL } from "@/lib/format";
import { valorPorExtensoBRL } from "@/lib/extenso";
import { mesPorExtenso } from "@/lib/recibos";

/**
 * Reajuste do aluguel pelo IGP-M/FGV, índice usado nos contratos.
 * Fonte: série 189 do SGS do Banco Central (variação mensal do IGP-M, em %), pública e
 * acessível direto do navegador.
 */
const SERIE_IGPM = "https://api.bcb.gov.br/dados/serie/bcdata.sgs.189/dados";

export interface PontoIgpm { data: string; valor: string } // data "dd/mm/aaaa" (primeiro dia do mês)

export interface ReajusteIgpm {
  meses: { mes: string; variacao: number }[]; // mes "aaaa-mm-01"
  acumulado: number; // em %, ex.: 4.12
  periodo: string; // "outubro/2025 a setembro/2026"
  valorAnterior: number;
  valorReajustado: number; // igual ao anterior quando o acumulado não é positivo
}

function paraISO(dataBR: string) {
  const [dia, mes, ano] = dataBR.split("/");
  return `${ano}-${mes}-${dia}`;
}

export function formatarPercentual(valor: number) {
  return `${valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

/**
 * Acumula os 12 meses de IGP-M anteriores ao mês do reajuste. Se o acumulado for
 * zero ou negativo o aluguel não é reduzido: o contrato usa o IGP-M como limite de aumento.
 */
export function calcularReajusteIgpm(serie: PontoIgpm[], inicioReajusteISO: string, valorAnterior: number): ReajusteIgpm {
  const mesDoReajuste = `${inicioReajusteISO.slice(0, 7)}-01`;
  const anteriores = serie
    .map((p) => ({ mes: paraISO(p.data), variacao: Number(p.valor) }))
    .filter((p) => p.mes < mesDoReajuste && Number.isFinite(p.variacao))
    .sort((a, b) => a.mes.localeCompare(b.mes));
  const meses = anteriores.slice(-12);
  if (meses.length < 12) {
    throw new Error("O Banco Central não devolveu 12 meses de IGP-M para calcular o reajuste. Tente de novo em alguns minutos ou preencha o reajuste manualmente no texto.");
  }
  const fator = meses.reduce((f, m) => f * (1 + m.variacao / 100), 1);
  const acumulado = Math.round((fator - 1) * 10000) / 100;
  const valorReajustado = acumulado > 0 ? Math.round(valorAnterior * (1 + acumulado / 100) * 100) / 100 : valorAnterior;
  return {
    meses,
    acumulado,
    periodo: `${mesPorExtenso(meses[0].mes)} a ${mesPorExtenso(meses[meses.length - 1].mes)}`,
    valorAnterior,
    valorReajustado,
  };
}

export async function buscarSerieIgpm(inicioReajusteISO: string, hoje = new Date()): Promise<PontoIgpm[]> {
  const [ano, mes] = inicioReajusteISO.split("-").map(Number);
  // Busca até o mês do reajuste ou até hoje, o que vier antes: se a renovação começa no futuro,
  // os meses mais recentes ainda não existem e o cálculo usa os 12 últimos já publicados.
  const fimReajuste = new Date(Date.UTC(ano, mes, 0));
  const hojeUTC = new Date(Date.UTC(hoje.getFullYear(), hoje.getMonth(), hoje.getDate()));
  const fim = fimReajuste < hojeUTC ? fimReajuste : hojeUTC;
  // 18 meses para trás, com folga para os meses que o Banco Central ainda não publicou.
  const inicio = new Date(Date.UTC(fim.getUTCFullYear(), fim.getUTCMonth() - 18, 1));
  const br = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
  const resposta = await fetch(`${SERIE_IGPM}?formato=json&dataInicial=${br(inicio)}&dataFinal=${br(fim)}`).catch(() => null);
  if (!resposta?.ok) throw new Error("Não foi possível consultar o IGP-M no Banco Central agora. Tente de novo em alguns minutos.");
  return resposta.json() as Promise<PontoIgpm[]>;
}

/** Códigos do reajuste para os modelos de aditivo. */
export function placeholdersReajuste(r: ReajusteIgpm): Record<string, string> {
  const acumulado = formatarPercentual(r.acumulado);
  const reajustado = `${formatBRL(r.valorReajustado)} (${valorPorExtensoBRL(r.valorReajustado)})`;
  return {
    igpm_acumulado: acumulado,
    igpm_periodo: r.periodo,
    valor_aluguel_reajustado: formatBRL(r.valorReajustado),
    valor_aluguel_reajustado_extenso: valorPorExtensoBRL(r.valorReajustado),
    texto_reajuste_igpm: r.acumulado > 0
      ? `O aluguel mensal de ${formatBRL(r.valorAnterior)} fica reajustado pela variação acumulada do IGP-M/FGV no período de ${r.periodo}, de ${acumulado}, passando a ser de ${reajustado}.`
      : `A variação acumulada do IGP-M/FGV no período de ${r.periodo} foi de ${acumulado}, razão pela qual o aluguel mensal permanece em ${reajustado}, sem redução.`,
  };
}

export function usaReajusteIgpm(conteudo: string) {
  return /#(igpm_|valor_aluguel_reajustado|texto_reajuste_igpm)/.test(conteudo);
}
