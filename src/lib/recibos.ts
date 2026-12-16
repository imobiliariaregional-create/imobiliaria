import { formatBRL, formatDate, todayISO } from "@/lib/format";
import { dataPorExtenso, valorPorExtensoBRL } from "@/lib/extenso";
import { enderecoImovel } from "@/lib/imovelLabel";
import type { DadosAdministradora } from "@/lib/administradora";
import type { Contrato, PagamentoMensal, Pessoa, Proprietario } from "@/lib/types";

/** Parágrafo que o gerador de PDF troca por uma quebra de página (um recibo por página). */
export const MARCADOR_QUEBRA_PAGINA = "[[QUEBRA_DE_PAGINA]]";

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export function mesPorExtenso(mesReferencia: string) {
  const [ano, mes] = mesReferencia.split("-");
  return `${MESES[Number(mes) - 1] ?? mes}/${ano}`;
}

/** Valor efetivamente pago no mês: aluguel + juros/multa de atraso cobrados. */
export function valorPagoNoMes(p: PagamentoMensal) {
  return Number(p.valor_bruto ?? 0) + Number(p.asaas_acrescimo_cobrado ?? 0);
}

export interface DadosRecibo {
  contrato: Contrato;
  pagamentos: PagamentoMensal[];
  locatario: Pessoa | null;
  locador: Proprietario | null;
}

function escapar(texto: string) {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const J = (t: string) => `<p style="text-align: justify;">${t}</p>`;
const C = (t: string) => `<div style="text-align: center;"><span style="font-size: 0.875rem;">${t}</span></div>`;
const celula = (t: string, negrito = false) =>
  `<td style="border:1px solid #94a3b8;padding:6px 8px;min-width:60px;"><div style="text-align: center;"><span style="font-size: 0.875rem;">${negrito ? `<b>${t}</b>` : t}</span></div></td>`;

/** HTML de um recibo: um contrato, um ou mais meses pagos. */
export function montarReciboHtml(dados: DadosRecibo, administradora: DadosAdministradora, hoje = todayISO()): string {
  const { contrato, locatario, locador } = dados;
  const pagamentos = [...dados.pagamentos].sort((a, b) => a.mes_referencia.localeCompare(b.mes_referencia));
  const total = pagamentos.reduce((soma, p) => soma + valorPagoNoMes(p), 0);
  const imovel = contrato.imoveis ? enderecoImovel(contrato.imoveis) : "";
  const meses = pagamentos.map((p) => mesPorExtenso(p.mes_referencia));
  const referencia = meses.length === 1 ? `do mês de ${meses[0]}` : `dos meses de ${meses.slice(0, -1).join(", ")} e ${meses[meses.length - 1]}`;
  const nomeLocatario = escapar(locatario?.nome ?? "LOCATÁRIO(A)");
  const docLocatario = locatario?.cpf_cnpj ? `, inscrito(a) no CPF/CNPJ sob o nº ${escapar(locatario.cpf_cnpj)}` : "";
  const nomeLocador = escapar(locador?.nome ?? "LOCADOR(A)");
  const docLocador = locador?.cpf_cnpj ? `, CPF/CNPJ nº ${escapar(locador.cpf_cnpj)}` : "";
  const adm = escapar(administradora.adm_razao_social ?? "");

  const linhas = pagamentos.map((p) =>
    `<tr>${celula(escapar(mesPorExtenso(p.mes_referencia)))}${celula(formatDate(p.data_vencimento))}${celula(formatDate(p.data_pagamento))}${celula(formatBRL(valorPagoNoMes(p)))}</tr>`
  ).join("");

  return [
    `<p style="text-align: center;"><b>RECIBO DE ALUGUEL</b></p>`,
    `<p style="text-align: center;"><b>${formatBRL(total)}</b></p><p><br></p>`,
    J(`Recebemos de <b>${nomeLocatario}</b>${docLocatario}, a importância de <b>${formatBRL(total)}</b> (${valorPorExtensoBRL(total)}), referente ao aluguel ${referencia} do imóvel situado em ${escapar(imovel)}, objeto do Contrato de Locação nº ${escapar(contrato.numero_contrato ?? "")}, por conta e ordem do(a) <b>LOCADOR(A)</b> <b>${nomeLocador}</b>${docLocador}, conforme discriminado abaixo:`),
    `<table style="border-collapse:collapse;width:100%;"><tbody>`,
    `<tr>${celula("Mês de referência", true)}${celula("Vencimento", true)}${celula("Pagamento", true)}${celula("Valor pago", true)}</tr>`,
    linhas,
    `<tr>${celula("Total", true)}${celula("")}${celula("")}${celula(formatBRL(total), true)}</tr>`,
    `</tbody></table>`,
    J(`Pelo que damos plena e geral quitação dos valores acima discriminados.`),
    `<div style="text-align: right;"><span style="font-size: 0.875rem;">Curionópolis, Pará, ${dataPorExtenso(hoje)}.</span></div><br><br>`,
    C("_______________________________________________"),
    C(`<b>${adm}</b>`),
    C(`CNPJ ${escapar(administradora.adm_cnpj ?? "")}`),
    C(`por conta e ordem de ${nomeLocador}`),
  ].join("");
}

/** Vários recibos num documento só, um por página. */
export function montarRecibosHtml(recibos: DadosRecibo[], administradora: DadosAdministradora, hoje = todayISO()) {
  return recibos.map((r) => montarReciboHtml(r, administradora, hoje)).join(`<p>${MARCADOR_QUEBRA_PAGINA}</p>`);
}
