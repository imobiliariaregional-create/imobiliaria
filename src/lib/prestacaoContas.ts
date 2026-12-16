import { formatBRL, formatDate, todayISO } from "@/lib/format";
import { dataPorExtenso } from "@/lib/extenso";
import { enderecoImovel } from "@/lib/imovelLabel";
import type { DadosAdministradora } from "@/lib/administradora";
import type { PagamentoMensal, Proprietario } from "@/lib/types";

export interface LinhaPrestacao {
  bruto: number;
  comissao: number;
  acrescimo: number; // juros/multa repassados ao proprietário
  liquido: number;
}

export function valoresDaLinha(p: PagamentoMensal): LinhaPrestacao {
  const bruto = Number(p.valor_bruto ?? 0);
  const comissao = Number(p.valor ?? 0);
  const acrescimo = Number(p.asaas_acrescimo_repassado ?? 0);
  return { bruto, comissao, acrescimo, liquido: bruto - comissao + acrescimo };
}

function escapar(t: string) {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const celula = (t: string, negrito = false, largura?: number) =>
  `<td style="border:1px solid #94a3b8;padding:4px 6px;${largura ? `width:${largura}%;` : ""}"><div style="text-align: center;"><span style="font-size: 0.75rem;">${negrito ? `<b>${t}</b>` : t}</span></div></td>`;

/** Valor sem o "R$" (o cabeçalho da coluna já diz que é em reais), para caber na tabela. */
const valor = (n: number) => n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Data curta dd/mm/aa. */
const dataCurta = (iso: string | null | undefined) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}` : "-");
const LARGURAS = [27, 11, 12, 13, 13, 13, 11];
const J = (t: string) => `<p style="text-align: justify;">${t}</p>`;
const C = (t: string) => `<div style="text-align: center;"><span style="font-size: 0.875rem;">${t}</span></div>`;

/** Relatório de prestação de contas de um proprietário no período, com papel timbrado. */
export function montarRelatorioPrestacaoHtml(opts: {
  proprietario: Proprietario;
  pagamentos: PagamentoMensal[];
  de: string;
  ate: string;
  administradora: DadosAdministradora | null;
  hoje?: string;
}): string {
  const { proprietario, de, ate, administradora } = opts;
  const pagamentos = [...opts.pagamentos].sort((a, b) => a.data_vencimento.localeCompare(b.data_vencimento));
  const totais = pagamentos.reduce((t, p) => {
    const v = valoresDaLinha(p);
    const recebido = p.status === "pago";
    return {
      bruto: t.bruto + v.bruto,
      recebido: t.recebido + (recebido ? v.bruto + v.acrescimo : 0),
      comissao: t.comissao + (recebido ? v.comissao : 0),
      liquido: t.liquido + (recebido ? v.liquido : 0),
      repassado: t.repassado + (p.valor_repassado !== null ? Number(p.valor_repassado) + (p.asaas_split_ativo ? v.acrescimo : 0) : 0),
    };
  }, { bruto: 0, recebido: 0, comissao: 0, liquido: 0, repassado: 0 });
  const aRepassar = Math.max(totais.liquido - totais.repassado, 0);

  const linhas = pagamentos.map((p) => {
    const v = valoresDaLinha(p);
    const im = p.contratos?.imoveis;
    const imovel = im ? [[im.rua, im.numero].filter(Boolean).join(", "), im.complemento].filter(Boolean).join(" · ") || enderecoImovel(im) : "-";
    const inquilino = p.contratos?.pessoas?.nome ?? "-";
    const repasse = p.valor_repassado !== null ? dataCurta(p.data_repasse) : p.status === "pago" ? "a repassar" : "-";
    const pago = p.status === "pago";
    return `<tr>${[
      `${escapar(imovel)}<br>${escapar(inquilino)}`,
      `${p.mes_referencia.slice(5, 7)}/${p.mes_referencia.slice(0, 4)}`,
      pago ? dataCurta(p.data_pagamento) : "em aberto",
      valor(v.bruto + (pago ? v.acrescimo : 0)),
      pago ? valor(v.comissao) : "-",
      pago ? valor(v.liquido) : "-",
      repasse,
    ].map((t, i) => celula(t, false, LARGURAS[i])).join("")}</tr>`;
  }).join("");

  const adm = administradora?.adm_razao_social ? escapar(administradora.adm_razao_social) : "IMOBILIÁRIA";
  return [
    `<p style="text-align: center;"><b>PRESTAÇÃO DE CONTAS</b></p>`,
    `<p style="text-align: center;">Período: ${formatDate(de)} a ${formatDate(ate)} (pelo vencimento do aluguel)</p><p><br></p>`,
    J(`<b>Proprietário(a):</b> ${escapar(proprietario.nome)}${proprietario.cpf_cnpj ? `, CPF/CNPJ nº ${escapar(proprietario.cpf_cnpj)}` : ""}.`),
    J(`<b>Administradora:</b> ${adm}${administradora?.adm_cnpj ? `, CNPJ nº ${escapar(administradora.adm_cnpj)}` : ""}.`),
    `<table style="border-collapse:collapse;width:100%;"><tbody>`,
    `<tr>${["Imóvel / locatário", "Mês", "Pago em", "Recebido (R$)", "Comissão (R$)", "Líquido (R$)", "Repasse"].map((t, i) => celula(t, true, LARGURAS[i])).join("")}</tr>`,
    linhas,
    `</tbody></table>`,
    `<p style="text-align: justify;"><span style="font-size: 0.75rem;">"Recebido" inclui juros e multa de atraso, que são repassados ao proprietário. "Repasse" mostra a data em que o valor foi repassado.</span></p>`,
    `<p><br></p>`,
    `<table style="border-collapse:collapse;width:100%;"><tbody>`,
    `<tr>${celula("Aluguéis do período", true)}${celula(formatBRL(totais.bruto))}</tr>`,
    `<tr>${celula("Recebido dos locatários (com juros/multa)", true)}${celula(formatBRL(totais.recebido))}</tr>`,
    `<tr>${celula("Comissão de administração", true)}${celula(formatBRL(totais.comissao))}</tr>`,
    `<tr>${celula("Líquido do proprietário", true)}${celula(formatBRL(totais.liquido))}</tr>`,
    `<tr>${celula("Já repassado", true)}${celula(formatBRL(totais.repassado))}</tr>`,
    `<tr>${celula("Saldo a repassar", true)}${celula(formatBRL(aRepassar), true)}</tr>`,
    `</tbody></table>`,
    `<p><br></p>`,
    `<div style="text-align: right;"><span style="font-size: 0.875rem;">Curionópolis, Pará, ${dataPorExtenso(opts.hoje ?? todayISO())}.</span></div><br><br>`,
    C("_______________________________________________"),
    C(`<b>${adm}</b>`),
    administradora?.adm_cnpj ? C(`CNPJ ${escapar(administradora.adm_cnpj)}`) : "",
    C("ADMINISTRADORA"),
  ].join("");
}
