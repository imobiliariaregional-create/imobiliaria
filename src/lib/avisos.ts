import { carregarPendencias, resumoPendencias } from "@/lib/pendencias";

/** Avisos de pendências no computador (notificação do Windows) e instalação como aplicativo. */

const INTERVALO_MS = 2 * 60 * 60 * 1000; // 2 horas
const CHAVE_ULTIMO_AVISO = "imobiliaria:ultimo-aviso-pendencias";

interface EventoInstalacao extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let eventoInstalacao: EventoInstalacao | null = null;
const ouvintes = new Set<() => void>();
const avisar = () => ouvintes.forEach((f) => f());

/** Chamado uma vez no início: registra o service worker e guarda o convite de instalação. */
export function iniciarAplicativo() {
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => undefined);
    });
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    eventoInstalacao = e as EventoInstalacao;
    avisar();
  });
  window.addEventListener("appinstalled", () => { eventoInstalacao = null; avisar(); });
}

export function aoMudarInstalacao(f: () => void) {
  ouvintes.add(f);
  return () => { ouvintes.delete(f); };
}

export const podeInstalar = () => eventoInstalacao !== null;
export const estaInstalado = () => window.matchMedia("(display-mode: standalone)").matches;

export async function instalarAplicativo() {
  if (!eventoInstalacao) return false;
  await eventoInstalacao.prompt();
  const { outcome } = await eventoInstalacao.userChoice;
  eventoInstalacao = null;
  avisar();
  return outcome === "accepted";
}

export const suportaAvisos = () => "Notification" in window && "serviceWorker" in navigator;
export const permissaoAvisos = (): NotificationPermission => (suportaAvisos() ? Notification.permission : "denied");

export async function pedirPermissaoAvisos() {
  if (!suportaAvisos()) return "denied" as NotificationPermission;
  return Notification.requestPermission();
}

async function mostrarAviso(titulo: string, corpo: string) {
  const opcoes: NotificationOptions = {
    body: corpo,
    tag: "pendencias-imobiliaria",
    icon: `${import.meta.env.BASE_URL}icons/icon-192.png`,
    data: { url: "./#/dashboard" },
  };
  const registro = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL);
  if (registro) await registro.showNotification(titulo, opcoes);
  else new Notification(titulo, opcoes);
}

/**
 * Confere as pendências e mostra o aviso se houver alguma e se mudou desde o último.
 * Com forcar, mostra mesmo sem mudança (usado no "Testar aviso").
 */
export async function verificarPendencias(forcar = false, aoAbrir = false) {
  if (permissaoAvisos() !== "granted") return;
  const linhas = resumoPendencias(await carregarPendencias());
  if (linhas.length === 0) {
    localStorage.removeItem(CHAVE_ULTIMO_AVISO);
    if (forcar) await mostrarAviso("Imobiliária Regional", "Nenhuma pendência no momento.");
    return;
  }
  const chave = linhas.join("|");
  // Ao abrir o sistema o aviso sempre aparece; nas conferências de 2 em 2 horas, só se mudou.
  if (!forcar && !aoAbrir && localStorage.getItem(CHAVE_ULTIMO_AVISO) === chave) return;
  localStorage.setItem(CHAVE_ULTIMO_AVISO, chave);
  await mostrarAviso("Pendências da Imobiliária Regional", linhas.join("\n"));
}

/** Liga a verificação ao abrir o sistema e a cada 2 horas. Devolve a função que desliga. */
export function iniciarVerificacaoPeriodica() {
  const executar = () => { verificarPendencias().catch(() => undefined); };
  const primeiro = window.setTimeout(() => { verificarPendencias(false, true).catch(() => undefined); }, 5000);
  const intervalo = window.setInterval(executar, INTERVALO_MS);
  return () => { window.clearTimeout(primeiro); window.clearInterval(intervalo); };
}
