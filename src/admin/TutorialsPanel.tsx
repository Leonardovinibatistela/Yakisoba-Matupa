import { useEffect, useState } from "react";

// Aba "Tutoriais": como instalar o painel como aplicativo (um vídeo por aparelho) + vídeos curtos das partes do painel.
// Pra colocar um vídeo: salve o arquivo em public/tutoriais/<id>.mp4 e publique. Ids de instalar: instalar-notebook, instalar-android,
// instalar-iphone. Ids da lista TUTORIALS abaixo: o próprio id de cada item. Sem o arquivo, o cartão mostra "Vídeo em breve".
// Dica: vídeo de até ~8 MB (720p, 1 a 2 minutos) pra abrir rápido no celular.
// ATENÇÃO: só libere esta aba pra equipe depois que o painel estiver configurado como aplicativo (hoje o site.webmanifest
// diz display "browser", então o Chrome não oferece "Instalar app" ainda). Além disso o start_url do manifest é "./" (o site do
// cliente, não o #admin): sem um manifest próprio do painel, o app instalado abriria o cardápio e não a tela de login do painel.

// Só entra na lista o vídeo que já existe. Pra adicionar outro: um item novo aqui + o arquivo em public/tutoriais/.
export const TUTORIALS: { id: string; title: string; text: string }[] = [
  { id: "entregas", title: "Entregas: taxa por bairro", text: "Colocar o valor dos bairros mais longe e ligar a cobrança por bairro. Quem não está cadastrado paga R$ 7,00." },
];

type Platform = "notebook" | "android" | "iphone";

const PLATFORMS: { id: Platform; label: string }[] = [
  { id: "notebook", label: "Notebook" },
  { id: "android", label: "Android" },
  { id: "iphone", label: "iPhone" },
];

const STEPS: Record<Platform, { title: string; steps: string[] }> = {
  notebook: {
    title: "Notebook (Chrome ou Edge)",
    steps: [
      "Abra o painel no Chrome ou no Edge.",
      "No Chrome: na barra de endereço, clique no ícone de instalar (um monitor com uma seta). Se ele não aparecer, abra o menu ⋮ > Salvar e compartilhar > Instalar página como app.",
      "No Edge: abra o menu ⋯ > Aplicativos > Instalar este site como um aplicativo.",
      "Clique em Instalar. O ícone da Sooba aparece na Área de Trabalho e no menu Iniciar.",
      "Abra o ícone e entre com seu e-mail e senha uma vez.",
    ],
  },
  android: {
    title: "Android (Chrome)",
    steps: [
      "Abra o painel no Chrome.",
      "Toque no menu ⋮ (três pontinhos, no canto de cima).",
      "Toque em “Instalar app” (ou “Adicionar à tela inicial”).",
      "Confirme. O ícone aparece na tela do celular.",
      "Abra o ícone e entre com seu e-mail e senha uma vez.",
    ],
  },
  iphone: {
    title: "iPhone (Safari)",
    steps: [
      "Abra o painel no Safari (não vale outro navegador).",
      "Toque em Compartilhar (o quadrado com uma seta para cima).",
      "Toque em “Adicionar à Tela de Início”.",
      "Toque em Adicionar. O ícone aparece na tela do celular.",
      "Abra o ícone e entre com seu e-mail e senha uma vez. No iPhone, o aplicativo instalado não usa o login do Safari.",
    ],
  },
};

/** Chute inicial do aparelho em uso (só escolhe qual aba abre primeiro; dá pra trocar). */
export function detectPlatform(userAgent: string, touchPoints: number): Platform {
  if (/iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && touchPoints > 1)) return "iphone";
  if (/Android/i.test(userAgent)) return "android";
  return "notebook";
}

/** O vídeo só aparece se o arquivo existir no site (confere o tipo, porque alguns servidores devolvem a página inicial no lugar). */
function VideoSlot({ id, title }: { id: string; title: string }) {
  const src = `tutoriais/${id}.mp4`;
  const [state, setState] = useState<"checking" | "ok" | "none">("checking");

  useEffect(() => {
    const controller = new AbortController();
    fetch(src, { method: "HEAD", signal: controller.signal })
      .then((response) => setState(response.ok && (response.headers.get("content-type") ?? "").startsWith("video/") ? "ok" : "none"))
      .catch(() => { if (!controller.signal.aborted) setState("none"); });
    return () => controller.abort();
  }, [src]);

  if (state === "ok") {
    return <video controls preload="metadata" playsInline aria-label={title} src={src} className="mt-3 aspect-video w-full rounded-xl bg-black" />;
  }
  return (
    <div className="mt-3 grid aspect-video w-full place-items-center rounded-xl border border-dashed border-white/15 bg-white/[0.03] text-center">
      <p className="px-3 text-sm font-semibold text-white/45">{state === "checking" ? "Carregando…" : "Vídeo em breve"}</p>
    </div>
  );
}

export default function TutorialsPanel() {
  const [platform, setPlatform] = useState<Platform>(() => detectPlatform(navigator.userAgent, navigator.maxTouchPoints ?? 0));
  const current = STEPS[platform];

  return (
    <section className="mt-6" aria-labelledby="tutoriais-titulo">
      <p className="text-xs font-bold uppercase tracking-[.18em] text-[#ff7c50]">Tutoriais</p>
      <h2 id="tutoriais-titulo" className="mt-1 font-display text-2xl font-extrabold tracking-[-.03em]">Como usar o painel</h2>
      <p className="mt-1.5 max-w-2xl text-sm text-white/55">Primeiro, como instalar o painel como aplicativo. Depois, vídeos curtos de cada parte.</p>

      <div className="mt-5 rounded-2xl border border-white/10 bg-[#171211] p-4 sm:p-6">
        <h3 className="font-display text-lg font-extrabold tracking-[-.02em]">Instalar como aplicativo</h3>
        <p className="mt-1 text-sm text-white/55">É grátis e leva um minuto. Escolha o seu aparelho:</p>
        <div role="group" aria-label="Aparelho" className="mt-3 flex flex-wrap gap-2">
          {PLATFORMS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={platform === item.id}
              onClick={() => setPlatform(item.id)}
              className={`min-h-11 rounded-full px-4 text-sm font-bold transition ${platform === item.id ? "bg-[#ff5a19] text-white" : "border border-white/15 text-white/70 hover:border-white/35 hover:text-white"}`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="mt-4">
          <h4 className="text-sm font-bold text-white">{current.title}</h4>
          <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-white/75 [overflow-wrap:anywhere]">
            {current.steps.map((step) => <li key={step}>{step}</li>)}
          </ol>
        </div>
        <VideoSlot key={platform} id={`instalar-${platform}`} title={`Instalar o painel como aplicativo: ${current.title}`} />
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        {TUTORIALS.map((item) => (
          <article key={item.id} className="rounded-2xl border border-white/10 bg-[#171211] p-4 sm:p-5">
            <h3 className="font-display text-base font-extrabold tracking-[-.02em] [overflow-wrap:anywhere]">{item.title}</h3>
            <p className="mt-1 text-sm text-white/55">{item.text}</p>
            <VideoSlot id={item.id} title={item.title} />
          </article>
        ))}
      </div>
    </section>
  );
}
