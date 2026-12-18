import { addMonthsISO, diffDiasISO } from "@/lib/format";
import type { Contrato, PagamentoMensal } from "@/lib/types";

/** Renova-se perto do vencimento; com mais folga que isso, o contrato provavelmente já foi renovado. */
const DIAS_FOLGA = 180;

export function pareceJaRenovado(vigenciaFinal: string | null | undefined, hoje: string) {
  return Boolean(vigenciaFinal) && diffDiasISO(vigenciaFinal!, hoje) > DIAS_FOLGA;
}

/**
 * Duração total em meses, do início ao fim da vigência (contratos antigos podem ter a
 * duração em branco ou diferente das datas). Mesma conta de private.meses_contrato no banco.
 */
export function duracaoTotal(contrato?: Partial<Pick<Contrato, "data_inicio" | "duracao_meses" | "vigencia_final">>): number | null {
  const { data_inicio: inicio, vigencia_final: fim } = contrato ?? {};
  if (!inicio || !fim || fim <= inicio) return contrato?.duracao_meses ?? null;
  const [a1, m1] = inicio.split("-").map(Number);
  const [a2, m2] = fim.split("-").map(Number);
  let meses = (a2 - a1) * 12 + (m2 - m1);
  if (addMonthsISO(inicio, meses) > fim) meses -= 1;
  return diffDiasISO(fim, addMonthsISO(inicio, meses)) >= 15 ? meses + 1 : meses;
}

/**
 * Aluguel do último mês que sobra ao desfazer a renovação. Só a administração guarda
 * o valor mês a mês; nos demais contratos devolve null e o valor é digitado.
 */
export function aluguelAntesDaRenovacao(
  contrato: Pick<Contrato, "tipo" | "data_inicio" | "duracao_meses" | "vigencia_final">,
  pagamentos: Pick<PagamentoMensal, "mes_referencia" | "valor_bruto">[],
  meses: number,
): number | null {
  const total = duracaoTotal(contrato);
  if (contrato.tipo !== "administracao" || total == null) return null;
  const restante = total - meses;
  if (restante < 1) return null;
  const ultimoMes = addMonthsISO(`${contrato.data_inicio.slice(0, 7)}-01`, restante - 1).slice(0, 7);
  const valor = Number(pagamentos.find((p) => p.mes_referencia.slice(0, 7) === ultimoMes)?.valor_bruto ?? 0);
  return valor > 0 ? valor : null;
}
