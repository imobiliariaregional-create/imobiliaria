import { iniciarVerificacaoPeriodica } from "@/lib/avisos";
import { useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { Nav } from "@/components/Nav";
import { ArrowLeft, Menu } from "lucide-react";

const pageNames: Record<string, string> = {
  dashboard: "Visão geral",
  imoveis: "Imóveis",
  proprietarios: "Proprietários",
  pessoas: "Clientes",
  contratos: "Contratos",
  autorizacoes: "Autorizações de administração",
  "modelos-contrato": "Modelos de contrato",
  pagamentos: "Pagamentos",
  "prestacao-contas": "Prestação de contas",
  "contas-consumo": "Água e energia",
  "notas-fiscais": "Notas fiscais",
  recibos: "Recibos",
};

/** Página "de cima" quando não há para onde voltar no histórico (ex.: link aberto direto). */
function paginaAcima(pathname: string) {
  const partes = pathname.split("/").filter(Boolean);
  return partes.length > 1 ? `/${partes.slice(0, -1).join("/")}` : "/dashboard";
}

const CHAVE_ROLAGEM = "imobiliaria:rolagem";

function lerRolagens(): Record<string, number> {
  try {
    return JSON.parse(sessionStorage.getItem(CHAVE_ROLAGEM) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * Ao voltar (botão Voltar ou do navegador), a página reabre na mesma altura em que estava.
 * Como as listas carregam os dados depois de abrir, tenta por até 2 s até a página ter altura suficiente.
 */
function useRestaurarRolagem() {
  const location = useLocation();
  const tipoNavegacao = useNavigationType();

  useEffect(() => {
    const chave = location.key;
    // Guarda a última altura desta página; grava ao sair dela (a próxima página pode mudar a rolagem).
    let ultimaAltura = window.scrollY;
    const salvar = () => { ultimaAltura = window.scrollY; };
    window.addEventListener("scroll", salvar, { passive: true });

    let tentativa: number | undefined;
    const alvo = lerRolagens()[chave];
    if (tipoNavegacao === "POP" && alvo) {
      const inicio = Date.now();
      const tentar = () => {
        if (document.documentElement.scrollHeight >= alvo + window.innerHeight || Date.now() - inicio > 2000) {
          window.scrollTo(0, alvo);
        } else {
          tentativa = window.setTimeout(tentar, 100);
        }
      };
      tentar();
    } else if (tipoNavegacao === "PUSH") {
      window.scrollTo(0, 0);
    }

    return () => {
      window.removeEventListener("scroll", salvar);
      const rolagens = lerRolagens();
      rolagens[chave] = ultimaAltura;
      try { sessionStorage.setItem(CHAVE_ROLAGEM, JSON.stringify(rolagens)); } catch { /* sem espaço: ignora */ }
      if (tentativa) window.clearTimeout(tentativa);
    };
  }, [location.key, tipoNavegacao]);
}

export function AppLayout() {
  useRestaurarRolagem();
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const section = location.pathname.split("/")[1];
  const mostrarVoltar = location.pathname !== "/dashboard" && location.pathname !== "/";

  function voltar() {
    // location.key "default" = primeira página aberta nesta aba: não há histórico para voltar.
    if (location.key !== "default" && window.history.length > 1) navigate(-1);
    else navigate(paginaAcima(location.pathname));
  }

  // Avisos de pendências no computador: ao abrir o sistema e a cada 2 horas.
  useEffect(() => iniciarVerificacaoPeriodica(), []);

  return (
    <div className="min-h-screen lg:flex">
      <Nav open={menuOpen} onClose={() => setMenuOpen(false)} />
      <div className="min-w-0 flex-1 lg:pl-[276px]">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200/80 bg-[#f4f6f5]/90 px-4 backdrop-blur-xl sm:px-6 lg:hidden">
          <button type="button" onClick={() => setMenuOpen(true)} className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white text-slate-700 shadow-sm" aria-label="Abrir menu">
            <Menu size={20} />
          </button>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-brand-700">Imobiliária Regional</p>
            <p className="text-sm font-semibold text-slate-900">{pageNames[section] ?? "Gestão"}</p>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1480px] px-4 py-6 sm:px-6 sm:py-8 lg:px-10 lg:py-10 xl:px-12">
          {mostrarVoltar && (
            <button type="button" onClick={voltar} className="mb-4 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-600 shadow-sm transition hover:bg-slate-50 hover:text-slate-900">
              <ArrowLeft size={16} /> Voltar
            </button>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
