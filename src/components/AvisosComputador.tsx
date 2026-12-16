import { useEffect, useState } from "react";
import { BellRing, MonitorDown } from "lucide-react";
import { Button, Card } from "@/components/ui";
import {
  aoMudarInstalacao, estaInstalado, instalarAplicativo, pedirPermissaoAvisos, permissaoAvisos,
  podeInstalar, suportaAvisos, verificarPendencias,
} from "@/lib/avisos";

/** Cartão do painel para ligar os avisos no computador e instalar o sistema como aplicativo. */
export function AvisosComputadorCard() {
  const [permissao, setPermissao] = useState(permissaoAvisos());
  const [instalavel, setInstalavel] = useState(podeInstalar());
  const [instalado, setInstalado] = useState(estaInstalado());
  const [mensagem, setMensagem] = useState<string | null>(null);

  useEffect(() => aoMudarInstalacao(() => { setInstalavel(podeInstalar()); setInstalado(estaInstalado()); }), []);

  async function ativar() {
    const resultado = await pedirPermissaoAvisos();
    setPermissao(resultado);
    if (resultado === "granted") {
      await verificarPendencias(true);
      setMensagem("Avisos ativados. Eles aparecem ao abrir o sistema e a cada 2 horas, quando houver pendência.");
    }
  }

  async function testar() {
    setMensagem("Enviando aviso de teste...");
    try {
      const linhas = await verificarPendencias(true);
      setMensagem(`Aviso enviado (${linhas?.length ? linhas.join(", ") : "nenhuma pendência"}). Se o balão não apareceu no canto da tela, o bloqueio está no Windows: veja as instruções abaixo.`);
    } catch (err) {
      setMensagem(`Não foi possível mostrar o aviso: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function instalar() {
    if (await instalarAplicativo()) setMensagem("Aplicativo instalado. Veja abaixo como fazer ele abrir junto com o Windows.");
  }

  const tudoPronto = permissao === "granted" && instalado;
  if (tudoPronto && !mensagem) return null;

  return (
    <Card className="mb-6 p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700"><BellRing size={19} /></span>
          <div className="text-sm">
            <p className="font-semibold text-slate-900">Avisos de pendências no computador</p>
            <p className="mt-1 text-slate-500">
              Mostra um aviso do Windows com o resumo das pendências ao abrir o sistema e a cada 2 horas (só quando algo mudou).
              Instale o sistema como aplicativo e deixe ele abrir junto com o Windows para não perder nenhum aviso.
            </p>
            {!instalado && (
              <p className="mt-2 text-xs text-slate-500">
                Para abrir junto com o Windows: depois de instalar, no Edge abra <b>edge://apps</b>, clique nos três pontos do aplicativo e marque
                <b> "Iniciar automaticamente ao entrar no dispositivo"</b>. No Chrome, abra <b>chrome://apps</b>, clique com o botão direito no
                aplicativo e marque <b>"Iniciar app ao fazer login"</b>.
              </p>
            )}
            {permissao === "denied" && suportaAvisos() && (
              <p className="mt-2 text-xs text-red-700">
                Os avisos estão bloqueados neste navegador. Clique no cadeado ao lado do endereço do site, em <b>Notificações</b>, escolha <b>Permitir</b> e recarregue a página.
              </p>
            )}
            {!suportaAvisos() && <p className="mt-2 text-xs text-red-700">Este navegador não mostra avisos. Use o Edge ou o Chrome.</p>}
            {mensagem && <p className="mt-2 text-xs font-medium text-brand-800">{mensagem}</p>}
            {permissao === "granted" && (
              <p className="mt-2 text-xs text-slate-500">
                Não aparece o balão? No Windows, abra <b>Configurações → Sistema → Notificações</b>: deixe as notificações ligadas, desligue o
                <b> "Não incomodar"</b> e ligue o <b>Microsoft Edge</b> (ou <b>Google Chrome</b>) na lista de aplicativos, com "Mostrar faixas de notificação" ativado.
              </p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {permissao === "default" && suportaAvisos() && <Button onClick={ativar}><BellRing size={15} className="mr-1" /> Ativar avisos</Button>}
          {permissao === "granted" && <Button variant="secondary" onClick={testar}>Testar aviso</Button>}
          {!instalado && instalavel && <Button variant="secondary" onClick={instalar}><MonitorDown size={15} className="mr-1" /> Instalar aplicativo</Button>}
        </div>
      </div>
    </Card>
  );
}
