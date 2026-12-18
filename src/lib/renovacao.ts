import { addMonthsISO, diffDiasISO } from "@/lib/format";
import type { Contrato, PagamentoMensal } from "@/lib/types";

/** Renova-se perto do vencimento; com mais folga que isso, o contrato provavelmente já foi renovado. */
const DIAS_FOLGA = 180;

export function pareceJaRenovado(vigenciaFinal: string | null | undefined, hoje: string) {
  return Boolean(vigenciaFinal) && diffDiasISO(vigenciaFinal!, hoje) > DIAS_FOLGA;
}

/**
 * Aluguel do último mês que sobra ao desfazer a renovação. Só a administração guarda
 * o valor mês a mês; nos demais contratos devolve null e o valor é digitado.
 */
export function aluguelAntesDaRenovacao(
  contrato: Pick<Contrato, "tipo" | "data_inicio" | "duracao_meses">,
  pagamentos: Pick<PagamentoMensal, "mes_referencia" | "valor_bruto">[],
  meses: number,
): number | null {
  if (contrato.tipo !== "administracao" || contrato.duracao_meses == null) return null;
  const restante = contrato.duracao_meses - meses;
  if (restante < 1) return null;
  const ultimoMes = addMonthsISO(`${contrato.data_inicio.slice(0, 7)}-01`, restante - 1).slice(0, 7);
  const valor = Number(pagamentos.find((p) => p.mes_referencia.slice(0, 7) === ultimoMes)?.valor_bruto ?? 0);
  return valor > 0 ? valor : null;
}
