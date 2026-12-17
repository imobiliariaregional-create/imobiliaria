import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { PageHeader, Card, Field, Input, Table, Th, Td, EmptyState, Badge, Button, LoadingState, ErrorState, TableToolbar } from "@/components/ui";
import { SeloAsaas } from "@/components/SeloAsaas";
import { firstDayOfMonthISO, formatBRL, formatDate, formatMonth, lastDayOfMonthISO, todayISO } from "@/lib/format";
import type { PagamentoMensal } from "@/lib/types";
import { useAuth } from "@/lib/auth";
import { normalizeSearch } from "@/lib/forms";
import { enderecoImovel } from "@/lib/imovelLabel";
import { gerarBoleto, consultarStatusBoleto, simularBoleto, type CorrecaoBoleto } from "@/lib/asaas";
import { useEstadoSalvo } from "@/lib/estadoSalvo";

const ASAAS_STATUS_LABEL: Record<string, string> = {
  PENDING: "Aguardando pagamento",
  RECEIVED: "Recebido",
  CONFIRMED: "Confirmado",
  OVERDUE: "Vencido",
  REFUNDED: "Estornado",
};

/** A Asaas não aceita vencimento retroativo: aluguel vencido vira boleto novo, já corrigido. */
function mensagemCorrecao(c: CorrecaoBoleto): string {
  return [
    `Aluguel vencido em ${formatDate(c.vencimentoOriginal)} (${c.diasAtraso} dias).`,
    "",
    `Aluguel:         ${formatBRL(c.valorOriginal)}`,
    `Multa (2%):      ${formatBRL(c.multa)}`,
    `Juros (1%/mês):  ${formatBRL(c.juros)}`,
    `Total:           ${formatBRL(c.total)}`,
    "",
    `Vencimento do novo boleto: ${formatDate(c.novoVencimento)}`,
    "",
    "Gerar o boleto com esse valor?",
  ].join("\n");
}

/** Contratos de administração com repasse direto ao proprietário ainda não têm split configurado. */
function podeGerarBoleto(p: PagamentoMensal): boolean {
  return p.contratos?.tipo !== "administracao" || p.contratos.recebimento_aluguel === "imobiliaria";
}

const tipoLabel: Record<string, string> = {
  aluguel: "Aluguel",
  administracao: "Administração",
  venda: "Venda",
};

type StatusFiltro = "a_vencer" | "vencidos" | "liquidados" | "todos";

const statusFiltroLabel: Record<StatusFiltro, string> = {
  a_vencer: "A vencer",
  vencidos: "Vencidos",
  liquidados: "Liquidados",
  todos: "Todos",
};

export function PagamentosListPage() {
  const { papel } = useAuth();
  const [data, setData] = useState<PagamentoMensal[] | null>(null);
  const [search, setSearch] = useEstadoSalvo("pagamentos:search", "");
  const [tipo, setTipo] = useEstadoSalvo("pagamentos:tipo", "");
  const [statusFiltro, setStatusFiltro] = useEstadoSalvo<StatusFiltro>("pagamentos:statusFiltro", "a_vencer");
  const [dataInicio, setDataInicio] = useEstadoSalvo("pagamentos:dataInicio", firstDayOfMonthISO());
  const [dataFim, setDataFim] = useEstadoSalvo("pagamentos:dataFim", lastDayOfMonthISO());
  const [boletoPendingId, setBoletoPendingId] = useState<string | null>(null);
  const [erroBoleto, setErroBoleto] = useState<string | null>(null);
  const hoje = todayISO();
  const filtered = useMemo(() => (data ?? []).filter((item) => {
    const contrato = item.contratos;
    const haystack = normalizeSearch([contrato?.pessoas?.nome, contrato?.imoveis ? enderecoImovel(contrato.imoveis) : "", item.status, item.mes_referencia].join(" "));
    const atrasado = item.status === "pendente" && item.data_vencimento < hoje;
    const statusOk =
      statusFiltro === "todos" ? true :
      statusFiltro === "liquidados" ? item.status === "pago" :
      statusFiltro === "vencidos" ? atrasado :
      item.status === "pendente" && !atrasado;
    const periodoOk = (!dataInicio || item.data_vencimento >= dataInicio) && (!dataFim || item.data_vencimento <= dataFim);
    return (!tipo || contrato?.tipo === tipo) && statusOk && periodoOk && haystack.includes(normalizeSearch(search));
  }), [data, search, tipo, statusFiltro, dataInicio, dataFim, hoje]);

  async function reload() {
    const { data } = await supabase
      .from("pagamentos_mensais")
      .select("*, contratos(*, imoveis(*), pessoas(*))")
      .order("mes_referencia", { ascending: false })
      .returns<PagamentoMensal[]>();
    setData(data ?? []);
  }

  useEffect(() => {
    reload();
  }, []);

  async function toggle(p: PagamentoMensal) {
    const pago = p.status === "pago";
    if (pago && p.valor_repassado !== null) {
      alert("Desfaça o repasse ao proprietário antes de marcar este pagamento como pendente.");
      return;
    }
    const { error } = await supabase
      .from("pagamentos_mensais")
      .update({ status: pago ? "pendente" : "pago", data_pagamento: pago ? null : todayISO() })
      .eq("id", p.id);
    if (error) {
      alert(error.message);
      return;
    }
    reload();
  }

  async function handleGerarBoleto(p: PagamentoMensal) {
    setErroBoleto(null);
    setBoletoPendingId(p.id);
    try {
      const correcao = await simularBoleto(p.id);
      if (correcao.vencido && !window.confirm(mensagemCorrecao(correcao))) return;
      await gerarBoleto(p.id);
      await reload();
    } catch (err) {
      setErroBoleto(err instanceof Error ? err.message : "Erro ao gerar boleto.");
    } finally {
      setBoletoPendingId(null);
    }
  }

  async function handleAtualizarStatusBoleto(p: PagamentoMensal) {
    if (!p.asaas_charge_id) return;
    setErroBoleto(null);
    setBoletoPendingId(p.id);
    try {
      await consultarStatusBoleto(p.asaas_charge_id);
      await reload();
    } catch (err) {
      setErroBoleto(err instanceof Error ? err.message : "Erro ao consultar status do boleto.");
    } finally {
      setBoletoPendingId(null);
    }
  }

  return (
    <div>
      <PageHeader title="Pagamentos (valores a receber pela imobiliária)" />
      <div className="mb-4 flex items-center justify-end">
        <SeloAsaas />
      </div>
      <div className="mb-4 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {(Object.entries(statusFiltroLabel) as [StatusFiltro, string][]).map(([value, label]) => (
            <Button
              key={value}
              type="button"
              variant={statusFiltro === value ? "primary" : "secondary"}
              onClick={() => setStatusFiltro(value)}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="flex items-end gap-2">
          <Field label="Vencimento de" htmlFor="periodo_inicio">
            <Input id="periodo_inicio" type="date" value={dataInicio} onChange={(e) => setDataInicio(e.target.value)} />
          </Field>
          <Field label="até" htmlFor="periodo_fim">
            <Input id="periodo_fim" type="date" value={dataFim} onChange={(e) => setDataFim(e.target.value)} />
          </Field>
          {(dataInicio || dataFim) && (
            <Button type="button" variant="secondary" onClick={() => { setDataInicio(""); setDataFim(""); }}>
              Limpar período
            </Button>
          )}
        </div>
      </div>
      <TableToolbar search={search} onSearch={setSearch} total={data?.length ?? 0} shown={filtered.length} filter={tipo} onFilter={setTipo} options={Object.entries(tipoLabel).map(([value, label]) => ({ value, label }))} />
      {erroBoleto && <ErrorState message={erroBoleto} />}
      <Card>
        {data === null ? (
          <LoadingState />
        ) : filtered.length > 0 ? (
          <Table>
            <thead>
              <tr>
                <Th>Locatário / comprador</Th>
                <Th>Endereço do imóvel</Th>
                <Th>Tipo</Th>
                <Th>Mês</Th>
                <Th>Valor de referência</Th>
                <Th>Receita da imobiliária</Th>
                <Th>Vencimento</Th>
                <Th>Status</Th>
                <Th>Boleto</Th>
                <Th>Ação</Th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => {
                const atrasado = p.status === "pendente" && p.data_vencimento < hoje;
                return (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <Td>
                      <Link to={`/contratos/${p.contrato_id}`} className="text-brand-700 hover:underline font-medium">
                        {p.contratos?.pessoas?.nome ?? "-"}
                      </Link>
                    </Td>
                    <Td>
                      <Link to={`/contratos/${p.contrato_id}`} className="text-brand-700 hover:underline font-medium">
                        {p.contratos?.imoveis ? enderecoImovel(p.contratos.imoveis) : "-"}
                      </Link>
                    </Td>
                    <Td>{p.contratos ? tipoLabel[p.contratos.tipo] : "-"}</Td>
                    <Td>{formatMonth(p.mes_referencia.slice(0, 7))}</Td>
                    <Td>{formatBRL(p.valor_bruto)}</Td>
                    <Td>{formatBRL(p.valor)}</Td>
                    <Td>{formatDate(p.data_vencimento)}</Td>
                    <Td>
                      <Badge color={p.status === "pago" ? "green" : atrasado ? "red" : "yellow"}>
                        {p.status === "pago"
                          ? p.contratos?.tipo === "administracao" && p.contratos.recebimento_aluguel === "imobiliaria" ? "aluguel recebido" : "receita recebida"
                          : atrasado ? "atrasado" : "pendente"}
                      </Badge>
                    </Td>
                    <Td>
                      {!podeGerarBoleto(p) ? (
                        <span className="text-xs text-slate-400">Indisponível (repasse direto)</span>
                      ) : !p.asaas_charge_id ? (
                        (papel === "admin" || papel === "financeiro") ? (
                          <Button type="button" variant="secondary" disabled={boletoPendingId === p.id} onClick={() => handleGerarBoleto(p)}>
                            {boletoPendingId === p.id ? "Gerando..." : "Gerar boleto"}
                          </Button>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )
                      ) : (
                        <div className="flex flex-col gap-1 text-xs">
                          <Badge color={p.asaas_status === "RECEIVED" || p.asaas_status === "CONFIRMED" ? "green" : p.asaas_status === "OVERDUE" ? "red" : "yellow"}>
                            {ASAAS_STATUS_LABEL[p.asaas_status ?? ""] ?? p.asaas_status}
                          </Badge>
                          <div className="flex flex-wrap gap-2">
                            {p.asaas_boleto_url && (
                              <a href={p.asaas_boleto_url} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                                Ver boleto
                              </a>
                            )}
                            {p.asaas_linha_digitavel && (
                              <button
                                type="button"
                                className="text-brand-700 hover:underline"
                                onClick={() => navigator.clipboard.writeText(p.asaas_linha_digitavel!)}
                              >
                                Copiar linha digitável
                              </button>
                            )}
                            <button type="button" className="text-slate-500 hover:underline" disabled={boletoPendingId === p.id} onClick={() => handleAtualizarStatusBoleto(p)}>
                              {boletoPendingId === p.id ? "Atualizando..." : "Atualizar"}
                            </button>
                          </div>
                        </div>
                      )}
                    </Td>
                    <Td>
                      {(papel === "admin" || papel === "financeiro") ? <Button
                        type="button"
                        variant="secondary"
                        disabled={p.status === "pago" && p.valor_repassado !== null}
                        onClick={() => toggle(p)}
                      >
                        {p.status === "pago"
                          ? "Desfazer recebimento"
                          : p.contratos?.tipo === "administracao" && p.contratos.recebimento_aluguel === "imobiliaria"
                            ? "Registrar aluguel recebido"
                            : "Registrar comissão recebida"}
                      </Button> : <span className="text-xs text-slate-400">Somente leitura</span>}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        ) : (
          <EmptyState message={data.length ? "Nenhum pagamento corresponde aos filtros." : "Nenhum pagamento gerado ainda. Crie um contrato para começar."} />
        )}
      </Card>
    </div>
  );
}
