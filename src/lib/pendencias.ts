import { supabase } from "@/lib/supabase";
import { addDaysISO, diffDiasISO, todayISO } from "@/lib/format";
import { camposFaltando, type ItemIncompleto } from "@/lib/cadastro";
import type { ContaConsumo, Contrato, LaudoVistoria, PagamentoMensal, Pessoa, Proprietario } from "@/lib/types";

export interface CadastroIncompleto extends ItemIncompleto {
  comContratoAtivo: boolean;
}

export interface Pendencias {
  contratosAVencer: Contrato[];
  contratosVencidos: Contrato[];
  visitasAgendar: { contrato: Contrato; proxima: string }[];
  vistoriaSaidaPendente: Contrato[];
  pagamentosPendentes: PagamentoMensal[];
  contasPendentes: ContaConsumo[];
  cadastrosIncompletos: CadastroIncompleto[];
  totalRecebidoMes: number;
}

/** Tudo o que o painel mostra; também alimenta os avisos no computador. */
export async function carregarPendencias(): Promise<Pendencias> {
  const hoje = todayISO();
  const em90Dias = addDaysISO(hoje, 90);
  const mesAtual = hoje.slice(0, 7);

  const [contratosAtivosRes, candidatosVistoriaRes, pagamentosRes, contasRes, pagamentosDoMesRes, pessoasRes, proprietariosRes] = await Promise.all([
    supabase.from("contratos").select("*, imoveis(*), pessoas(*)").eq("status", "ativo").returns<Contrato[]>(),
    supabase.from("contratos").select("*, imoveis(*), pessoas(*)").or(`status.neq.ativo,vigencia_final.lt.${hoje}`).returns<Contrato[]>(),
    supabase.from("pagamentos_mensais").select("*, contratos(*, imoveis(*), pessoas(*))").eq("status", "pendente").lte("data_vencimento", hoje)
      .order("data_vencimento", { ascending: true }).returns<PagamentoMensal[]>(),
    supabase.from("contas_consumo").select("*, imoveis(*)").eq("status_pagamento", "pendente").order("mes_referencia", { ascending: true }).returns<ContaConsumo[]>(),
    supabase.from("pagamentos_mensais").select("valor").eq("status", "pago").gte("data_pagamento", `${mesAtual}-01`),
    supabase.from("pessoas").select("*").order("nome").returns<Pessoa[]>(),
    supabase.from("proprietarios").select("*").order("nome").returns<Proprietario[]>(),
  ]);

  const contratosAtivos = contratosAtivosRes.data ?? [];
  const porVigencia = (a: Contrato, b: Contrato) => (a.vigencia_final ?? "").localeCompare(b.vigencia_final ?? "");
  const contratosAVencer = contratosAtivos.filter((c) => !c.nao_renovar && c.vigencia_final && c.vigencia_final >= hoje && c.vigencia_final <= em90Dias).sort(porVigencia);
  const contratosVencidos = contratosAtivos.filter((c) => !c.nao_renovar && c.vigencia_final && c.vigencia_final < hoje).sort(porVigencia);

  const visitasAgendar = contratosAtivos
    .filter((c) => c.periodo_visita_dias)
    .map((c) => ({ contrato: c, proxima: addDaysISO(c.data_ultima_visita ?? c.data_inicio, c.periodo_visita_dias!) }))
    .filter((v) => diffDiasISO(v.proxima, hoje) <= 2)
    .sort((a, b) => a.proxima.localeCompare(b.proxima));

  const candidatosVistoria = candidatosVistoriaRes.data ?? [];
  let vistoriaSaidaPendente: Contrato[] = [];
  if (candidatosVistoria.length > 0) {
    const { data: laudosSaida } = await supabase.from("laudos_vistoria").select("contrato_id").eq("tipo", "saida")
      .in("contrato_id", candidatosVistoria.map((c) => c.id)).returns<Pick<LaudoVistoria, "contrato_id">[]>();
    const idsComVistoria = new Set((laudosSaida ?? []).map((l) => l.contrato_id));
    vistoriaSaidaPendente = candidatosVistoria.filter((c) => !idsComVistoria.has(c.id));
  }

  const clientesAtivos = new Set(contratosAtivos.map((c) => c.pessoa_id).filter(Boolean));
  const proprietariosAtivos = new Set(contratosAtivos.map((c) => c.imoveis?.proprietario_id).filter(Boolean));
  const cadastrosIncompletos: CadastroIncompleto[] = [
    ...(pessoasRes.data ?? []).map((p) => ({ id: p.id, nome: p.nome, tipo: "cliente" as const, papel: "CLIENTE", faltando: camposFaltando(p), comContratoAtivo: clientesAtivos.has(p.id) })),
    ...(proprietariosRes.data ?? []).map((p) => ({ id: p.id, nome: p.nome, tipo: "proprietario" as const, papel: "PROPRIETÁRIO", faltando: camposFaltando(p, { incluirRecebimento: true }), comContratoAtivo: proprietariosAtivos.has(p.id) })),
  ]
    .filter((i) => i.faltando.length > 0)
    .sort((a, b) => Number(b.comContratoAtivo) - Number(a.comContratoAtivo) || a.nome.localeCompare(b.nome));

  return {
    contratosAVencer,
    contratosVencidos,
    visitasAgendar,
    vistoriaSaidaPendente,
    pagamentosPendentes: pagamentosRes.data ?? [],
    contasPendentes: contasRes.data ?? [],
    cadastrosIncompletos,
    totalRecebidoMes: (pagamentosDoMesRes.data ?? []).reduce((acc, p: { valor: number }) => acc + Number(p.valor), 0),
  };
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Linhas do aviso resumido; vazio quando não há pendência. */
export function resumoPendencias(p: Pendencias): string[] {
  return [
    p.pagamentosPendentes.length && plural(p.pagamentosPendentes.length, "aluguel em atraso", "aluguéis em atraso"),
    p.contratosVencidos.length && plural(p.contratosVencidos.length, "contrato vencido", "contratos vencidos"),
    p.contratosAVencer.length && plural(p.contratosAVencer.length, "contrato a vencer em 90 dias", "contratos a vencer em 90 dias"),
    p.visitasAgendar.length && plural(p.visitasAgendar.length, "visita a agendar", "visitas a agendar"),
    p.vistoriaSaidaPendente.length && plural(p.vistoriaSaidaPendente.length, "vistoria de saída pendente", "vistorias de saída pendentes"),
    p.contasPendentes.length && plural(p.contasPendentes.length, "conta de água/energia pendente", "contas de água/energia pendentes"),
    p.cadastrosIncompletos.length && plural(p.cadastrosIncompletos.length, "cadastro incompleto", "cadastros incompletos"),
  ].filter((linha): linha is string => Boolean(linha));
}
