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
    throw new Error("O IGP-M dos 12 meses anteriores ao reajuste ainda não está disponível no Banco Central. Preencha o reajuste manualmente no texto.");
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

export async function buscarSerieIgpm(inicioReajusteISO: string): Promise<PontoIgpm[]> {
  const [ano, mes] = inicioReajusteISO.split("-").map(Number);
  // Pega 15 meses para trás, com folga para meses ainda não publicados.
  const inicio = new Date(Date.UTC(ano, mes - 1 - 15, 1));
  const dataInicial = `01/${String(inicio.getUTCMonth() + 1).padStart(2, "0")}/${inicio.getUTCFullYear()}`;
  const dataFinal = `${String(new Date(Date.UTC(ano, mes, 0)).getUTCDate()).padStart(2, "0")}/${String(mes).padStart(2, "0")}/${ano}`;
  const resposta = await fetch(`${SERIE_IGPM}?formato=json&dataInicial=${dataInicial}&dataFinal=${dataFinal}`).catch(() => null);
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
