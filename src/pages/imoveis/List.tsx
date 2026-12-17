import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { PageHeader, Card, Table, Th, Td, EmptyState, Badge, LoadingState, TableToolbar, Select, Button } from "@/components/ui";
import { addDaysISO, todayISO } from "@/lib/format";
import { camposFaltandoImovel } from "@/lib/cadastro";
import { imovelLabel, enderecoImovel, mapaContratosAtivosPorImovel } from "@/lib/imovelLabel";
import type { Contrato, Imovel } from "@/lib/types";
import { useAuth } from "@/lib/auth";
import { normalizeSearch } from "@/lib/forms";
import { useEstadoSalvo } from "@/lib/estadoSalvo";

const tipoLabel: Record<string, string> = {
  aluguel: "Aluguel",
  administracao: "Administração",
  venda: "Venda",
};

const statusColor: Record<string, "green" | "blue" | "slate"> = {
  disponivel: "blue",
  ocupado: "green",
  vendido: "slate",
};

const situacaoLabel: Record<string, string> = {
  ocupado: "Ocupados",
  disponivel: "Desocupados (disponíveis)",
  vendido: "Vendidos",
  vence_60: "Contrato vencendo em até 60 dias",
  vencido: "Contrato vencido",
  nao_renovar: "Marcados para não renovar",
  sem_proprietario: "Sem proprietário",
  incompleto: "Endereço incompleto",
};

function passaSituacao(situacao: string, imovel: Imovel, contrato: Contrato | null) {
  const hoje = todayISO();
  const fim = contrato?.vigencia_final ?? null;
  switch (situacao) {
    case "ocupado":
    case "disponivel":
    case "vendido":
      return imovel.status === situacao;
    case "vence_60":
      return Boolean(fim && fim >= hoje && fim <= addDaysISO(hoje, 60));
    case "vencido":
      return Boolean(fim && fim < hoje);
    case "nao_renovar":
      return Boolean(contrato?.nao_renovar);
    case "sem_proprietario":
      return !imovel.proprietario_id;
    case "incompleto":
      return camposFaltandoImovel(imovel).length > 0;
    default:
      return true;
  }
}

export function ImoveisListPage() {
  const { papel } = useAuth();
  const [data, setData] = useState<Imovel[] | null>(null);
  const [contratosAtivos, setContratosAtivos] = useState<Map<string, Contrato>>(new Map());
  const [search, setSearch] = useEstadoSalvo("imoveis:search", "");
  const [tipo, setTipo] = useEstadoSalvo("imoveis:tipo", "");
  const [situacao, setSituacao] = useEstadoSalvo("imoveis:situacao", "");
  const [tipoImovel, setTipoImovel] = useEstadoSalvo("imoveis:tipoImovel", "");
  const filtered = useMemo(() => (data ?? []).filter((item) => {
    const contrato = contratosAtivos.get(item.id);
    const haystack = normalizeSearch([enderecoImovel(item), item.proprietarios?.nome, contrato?.pessoas?.nome, item.status, item.tipo_imovel].join(" "));
    return (!tipo || item.tipo_operacao === tipo)
      && (!tipoImovel || item.tipo_imovel === tipoImovel)
      && passaSituacao(situacao, item, contrato ?? null)
      && haystack.includes(normalizeSearch(search));
  }), [data, contratosAtivos, search, tipo, situacao, tipoImovel]);
  const contagem = useMemo(() => {
    const total: Record<string, number> = {};
    for (const chave of Object.keys(situacaoLabel)) {
      total[chave] = (data ?? []).filter((item) => passaSituacao(chave, item, contratosAtivos.get(item.id) ?? null)).length;
    }
    return total;
  }, [data, contratosAtivos]);

  useEffect(() => {
    supabase
      .from("imoveis")
      .select("*, proprietarios(*)")
      .order("created_at", { ascending: false })
      .returns<Imovel[]>()
      .then(async ({ data }) => {
        const imoveis = data ?? [];
        setData(imoveis);
        setContratosAtivos(await mapaContratosAtivosPorImovel(imoveis.map((i) => i.id)));
      });
  }, []);

  return (
    <div>
      <PageHeader title="Imóveis" action={papel === "admin" || papel === "corretor" ? { href: "/imoveis/novo", label: "Novo imóvel" } : undefined} />
      <TableToolbar search={search} onSearch={setSearch} total={data?.length ?? 0} shown={filtered.length} filter={tipo} onFilter={setTipo} options={Object.entries(tipoLabel).map(([value, label]) => ({ value, label }))} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select aria-label="Situação do imóvel" className="w-auto" value={situacao} onChange={(e) => setSituacao(e.target.value)}>
          <option value="">Todas as situações</option>
          {Object.entries(situacaoLabel).map(([value, label]) => (
            <option key={value} value={value}>{label} ({contagem[value] ?? 0})</option>
          ))}
        </Select>
        <Select aria-label="Tipo de imóvel" className="w-auto" value={tipoImovel} onChange={(e) => setTipoImovel(e.target.value)}>
          <option value="">Residencial e comercial</option>
          <option value="residencial">Residencial</option>
          <option value="comercial">Comercial</option>
        </Select>
        {(situacao || tipoImovel || tipo || search) && (
          <Button type="button" variant="secondary" onClick={() => { setSituacao(""); setTipoImovel(""); setTipo(""); setSearch(""); }}>Limpar filtros</Button>
        )}
      </div>
      <Card>
        {data === null ? (
          <LoadingState />
        ) : filtered.length > 0 ? (
          <Table>
            <thead>
              <tr>
                <Th>Imóvel</Th>
                <Th>Proprietário</Th>
                <Th>Tipo</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((imovel) => {
                const contratoAtivo = contratosAtivos.get(imovel.id) ?? null;
                return (
                  <tr key={imovel.id} className="hover:bg-slate-50">
                    <Td>
                      <Link to={`/imoveis/${imovel.id}`} className="text-brand-700 hover:underline font-medium">
                        {imovelLabel(imovel, contratoAtivo)}
                      </Link>
                      <p className="text-slate-500 text-xs">
                        {enderecoImovel(imovel)}
                      </p>
                    </Td>
                    <Td>{imovel.proprietarios?.nome ?? "-"}</Td>
                    <Td>{tipoLabel[imovel.tipo_operacao]}</Td>
                    <Td>
                      <Badge color={statusColor[imovel.status]}>{imovel.status}</Badge>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        ) : (
          <EmptyState message={data.length ? "Nenhum imóvel corresponde aos filtros." : "Nenhum imóvel cadastrado ainda."} />
        )}
      </Card>
    </div>
  );
}
