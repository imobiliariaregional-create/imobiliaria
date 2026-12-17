import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { PageHeader, Card, Table, Th, Td, EmptyState, Badge, Button, Field, Select, Input, LoadingState, TableToolbar } from "@/components/ui";
import { SeloAsaas } from "@/components/SeloAsaas";
import { firstDayOfMonthISO, formatBRL, formatDate, formatMonth, lastDayOfMonthISO, todayISO } from "@/lib/format";
import { buscarDadosAdministradora } from "@/lib/administradora";
import { gerarPdfDocumento, gerarWordDocumento, type FormatoDownload } from "@/lib/documentosModelo";
import { downloadBlob, type Orientacao } from "@/lib/exportContrato";
import { montarRelatorioPrestacaoHtml } from "@/lib/prestacaoContas";
import type { Proprietario, PagamentoMensal } from "@/lib/types";
import { useAuth } from "@/lib/auth";
import { normalizeSearch } from "@/lib/forms";
import { enderecoImovel } from "@/lib/imovelLabel";
import { transferirRepasse } from "@/lib/asaas";
import { useEstadoSalvo } from "@/lib/estadoSalvo";

/** Status vindos do Asaas mais os que a própria function grava quando nem chega a tentar. */
const TRANSFER_LABEL: Record<string, string> = {
  PENDING: "transferência a caminho do banco",
  BANK_PROCESSING: "transferência a caminho do banco",
  DONE: "depositado no banco do proprietário",
  FAILED: "transferência falhou",
  CANCELLED: "transferência cancelada",
  falhou: "transferência falhou",
  sem_credencial: "saque manual (subconta sem chave guardada)",
};


export function PrestacaoContasListPage() {
  const { papel } = useAuth();
  const [proprietarios, setProprietarios] = useState<Proprietario[]>([]);
  const [proprietarioId, setProprietarioId] = useEstadoSalvo<string>("prestacaoContas:proprietarioId", "");
  // Período pelo vencimento do aluguel; por padrão, do primeiro ao último dia do mês atual.
  const [de, setDe] = useEstadoSalvo<string>("prestacaoContas:de", firstDayOfMonthISO());
  const [ate, setAte] = useEstadoSalvo<string>("prestacaoContas:ate", lastDayOfMonthISO());
  const [exportando, setExportando] = useState<FormatoDownload | null>(null);
  const [orientacao, setOrientacao] = useEstadoSalvo<Orientacao>("prestacaoContas:orientacao", "paisagem");
  const [linhas, setLinhas] = useState<PagamentoMensal[] | null>(null);
  const [search, setSearch] = useEstadoSalvo("prestacaoContas:search", "");
  const [tipo, setTipo] = useEstadoSalvo("prestacaoContas:tipo", "");
  const [transferindoId, setTransferindoId] = useState<string | null>(null);
  const filtered = useMemo(() => (linhas ?? []).filter((item) => {
    const repassado = item.valor_repassado !== null ? "repassado" : "pendente";
    const haystack = normalizeSearch([item.contratos?.pessoas?.nome, item.contratos?.imoveis ? enderecoImovel(item.contratos.imoveis) : "", repassado].join(" "));
    return (!tipo || repassado === tipo) && haystack.includes(normalizeSearch(search));
  }), [linhas, search, tipo]);

  useEffect(() => {
    supabase
      .from("proprietarios")
      .select("*")
      .order("nome")
      .returns<Proprietario[]>()
      .then(({ data }) => {
        setProprietarios(data ?? []);
        if (data && data.length > 0 && !proprietarioId) setProprietarioId(data[0].id);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function reload() {
    if (!proprietarioId || !de || !ate) return;
    if (de > ate) { setLinhas([]); return; }
    setLinhas(null);
    const { data, error } = await supabase
      .from("pagamentos_mensais")
      .select("*, contratos!inner(*, pessoas(*), imoveis!inner(*, proprietarios!inner(*)))")
      .gte("data_vencimento", de)
      .lte("data_vencimento", ate)
      .eq("contratos.tipo", "administracao")
      .eq("contratos.recebimento_aluguel", "imobiliaria")
      .eq("contratos.imoveis.proprietario_id", proprietarioId)
      .order("data_vencimento", { ascending: true })
      .returns<PagamentoMensal[]>();
    if (error) {
      alert(error.message);
      setLinhas([]);
      return;
    }
    setLinhas(data ?? []);
  }

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proprietarioId, de, ate]);

  async function exportar(formato: FormatoDownload) {
    const proprietario = proprietarios.find((p) => p.id === proprietarioId);
    if (!proprietario) return;
    setExportando(formato);
    try {
      const administradora = await buscarDadosAdministradora().catch(() => null);
      const html = montarRelatorioPrestacaoHtml({ proprietario, pagamentos: filtered, de, ate, administradora });
      const blob = formato === "docx" ? await gerarWordDocumento(html, undefined, orientacao) : await gerarPdfDocumento(html, undefined, orientacao);
      downloadBlob(blob, `PRESTACAO DE CONTAS - ${proprietario.nome} - ${de} a ${ate}.${formato}`);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Erro ao exportar o relatório.");
    } finally {
      setExportando(null);
    }
  }

  async function handleTransferir(p: PagamentoMensal) {
    setTransferindoId(p.id);
    try {
      await transferirRepasse(p.id);
      await reload();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Erro ao transferir.");
    } finally {
      setTransferindoId(null);
    }
  }

  async function marcarRepassado(p: PagamentoMensal, liquido: number) {
    const jaRepassado = p.valor_repassado !== null;
    if (!jaRepassado && p.status !== "pago") {
      alert("Registre primeiro o recebimento do aluguel antes de marcar o repasse.");
      return;
    }
    const { error } = await supabase
      .from("pagamentos_mensais")
      .update({
        valor_repassado: jaRepassado ? null : liquido,
        data_repasse: jaRepassado ? null : todayISO(),
      })
      .eq("id", p.id);
    if (error) {
      alert(error.message);
      return;
    }
    reload();
  }

  const totalBruto = (linhas ?? []).reduce((acc, p) => acc + Number(p.valor_bruto), 0);
  const totalComissao = (linhas ?? []).reduce((acc, p) => acc + Number(p.valor), 0);
  const totalLiquido = totalBruto - totalComissao;

  return (
    <div>
      <PageHeader title="Prestação de Contas" />
      <div className="mb-4 flex items-center justify-end">
        <SeloAsaas />
      </div>
      <Card className="p-4 mb-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,2fr)_1fr_1fr_auto] sm:items-end">
          <Field label="Proprietário" htmlFor="proprietario">
            <Select id="proprietario" value={proprietarioId} onChange={(e) => setProprietarioId(e.target.value)}>
              {proprietarios.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Vencimento de" htmlFor="periodo_de">
            <Input id="periodo_de" type="date" value={de} max={ate || undefined} onChange={(e) => setDe(e.target.value)} />
          </Field>
          <Field label="até" htmlFor="periodo_ate">
            <Input id="periodo_ate" type="date" value={ate} min={de || undefined} onChange={(e) => setAte(e.target.value)} />
          </Field>
          <Button type="button" variant="secondary" onClick={() => { setDe(firstDayOfMonthISO()); setAte(lastDayOfMonthISO()); }}>Mês atual</Button>
        </div>
        {de > ate && <p className="mt-2 text-sm text-red-600">A data inicial está depois da final.</p>}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          <span className="text-sm text-slate-500">Exportar relatório do período (com os filtros da tabela):</span>
          <Select aria-label="Orientação do papel" className="w-auto" value={orientacao} onChange={(e) => setOrientacao(e.target.value as Orientacao)}>
            <option value="paisagem">Papel deitado (paisagem)</option>
            <option value="retrato">Papel em pé (retrato)</option>
          </Select>
          <Button type="button" disabled={!linhas?.length || exportando !== null} onClick={() => exportar("pdf")}>{exportando === "pdf" ? "Gerando..." : "Exportar PDF"}</Button>
          <Button type="button" variant="secondary" disabled={!linhas?.length || exportando !== null} onClick={() => exportar("docx")}>{exportando === "docx" ? "Gerando..." : "Exportar Word"}</Button>
        </div>
      </Card>

      <TableToolbar search={search} onSearch={setSearch} total={linhas?.length ?? 0} shown={filtered.length} filter={tipo} onFilter={setTipo} filterLabel="Repasse" options={[{ value: "pendente", label: "Repasse pendente" }, { value: "repassado", label: "Repassado" }]} />

      {linhas === null ? (
        <LoadingState />
      ) : filtered.length > 0 ? (
        <>
          <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Card className="p-5">
              <p className="text-sm text-slate-500">Aluguel bruto recebido</p>
              <p className="text-2xl font-semibold text-slate-900 mt-1">{formatBRL(totalBruto)}</p>
            </Card>
            <Card className="p-5">
              <p className="text-sm text-slate-500">Comissão da imobiliária</p>
              <p className="text-2xl font-semibold text-slate-900 mt-1">{formatBRL(totalComissao)}</p>
            </Card>
            <Card className="p-5">
              <p className="text-sm text-slate-500">Líquido a repassar ao proprietário</p>
              <p className="text-2xl font-semibold text-slate-900 mt-1">{formatBRL(totalLiquido)}</p>
            </Card>
          </div>

          <Card>
            <Table>
              <thead>
                <tr>
                  <Th>Imóvel</Th>
                  <Th>Locatário</Th>
                  <Th>Referência</Th>
                  <Th>Aluguel do inquilino</Th>
                  <Th>Bruto</Th>
                  <Th>Comissão</Th>
                  <Th>Líquido</Th>
                  <Th>Repasse</Th>
                  <Th>Ação</Th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => {
                  const bruto = Number(p.valor_bruto);
                  const comissao = Number(p.valor);
                  const liquido = bruto - comissao;
                  const repassado = p.valor_repassado !== null;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <Td>
                        <Link to={`/contratos/${p.contrato_id}`} className="text-brand-700 hover:underline font-medium">
                          {p.contratos?.imoveis ? enderecoImovel(p.contratos.imoveis) : "-"}
                        </Link>
                      </Td>
                      <Td>{p.contratos?.pessoas?.nome ?? "-"}</Td>
                      <Td>{formatMonth(p.mes_referencia)}<span className="block text-xs text-slate-500">vence {formatDate(p.data_vencimento)}</span></Td>
                      <Td>
                        <Badge color={p.status === "pago" ? "green" : "yellow"}>{p.status}</Badge>
                      </Td>
                      <Td>{formatBRL(bruto)}</Td>
                      <Td>{formatBRL(comissao)}</Td>
                      <Td className="font-medium">{formatBRL(liquido)}</Td>
                      <Td>
                        {repassado ? (
                          <Badge color="green">
                            {p.asaas_split_ativo ? "repassado automaticamente (Asaas) em " : "repassado em "}
                            {p.data_repasse?.split("-").reverse().join("/")}
                          </Badge>
                        ) : (
                          <Badge color="yellow">pendente</Badge>
                        )}
                        {p.asaas_split_ativo && (
                          <div className="mt-1 flex flex-col gap-1 text-xs">
                            {Number(p.asaas_acrescimo_repassado ?? 0) > 0 && (
                              <span className="text-slate-600">
                                + {formatBRL(p.asaas_acrescimo_repassado)} de juros/multa
                              </span>
                            )}
                            <span className={p.asaas_transfer_status === "DONE" ? "text-slate-600" : "text-slate-500"}>
                              {TRANSFER_LABEL[p.asaas_transfer_status ?? ""] ?? "aguardando transferência"}
                            </span>
                            {p.asaas_transfer_erro && <span className="text-red-600">{p.asaas_transfer_erro}</span>}
                            {p.asaas_transfer_status !== "DONE" && (papel === "admin" || papel === "financeiro") && (
                              <button
                                type="button"
                                className="self-start text-brand-700 hover:underline"
                                disabled={transferindoId === p.id}
                                onClick={() => handleTransferir(p)}
                              >
                                {transferindoId === p.id ? "Transferindo..." : "Transferir agora"}
                              </button>
                            )}
                          </div>
                        )}
                      </Td>
                      <Td>
                        {(papel === "admin" || papel === "financeiro") ? <Button
                          type="button"
                          variant="secondary"
                          disabled={!repassado && p.status !== "pago"}
                          title={!repassado && p.status !== "pago" ? "Marque primeiro o pagamento como recebido" : undefined}
                          onClick={() => marcarRepassado(p, liquido)}
                        >
                          {repassado ? "Desfazer" : "Marcar repassado"}
                        </Button> : <span className="text-xs text-slate-400">Somente leitura</span>}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>
        </>
      ) : (
        <EmptyState message={(linhas?.length ?? 0) > 0 ? "Nenhum lançamento corresponde aos filtros." : `Nenhum aluguel de administração com vencimento entre ${formatDate(de)} e ${formatDate(ate)}.`} />
      )}
    </div>
  );
}
