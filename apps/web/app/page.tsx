import { Icon } from "../components/icons";
import { SiteHeader } from "../components/shell";
import { UrlForm } from "../components/url-form";

const categories = [
  { icon: "performance", name: "Performance", description: "Velocidade de carregamento e estabilidade visual." },
  { icon: "seo", name: "SEO técnico", description: "Estrutura da página e sinais de indexação." },
  { icon: "accessibility", name: "Acessibilidade", description: "Barreiras ao uso por diferentes pessoas." },
  { icon: "passive_security", name: "Segurança passiva", description: "HTTPS e configurações visíveis ao público." },
  { icon: "responsiveness", name: "Responsividade", description: "Adaptação a diferentes tamanhos de tela." },
  { icon: "ui_ux", name: "UI/UX", description: "Clareza dos controles e da navegação." },
  { icon: "conversion", name: "Conversão", description: "Mensagem e caminho até a ação principal." },
] as const;

export default function HomePage() {
  return (
    <>
      <SiteHeader />
      <main id="conteudo" className="wrap landing">
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <h1 id="hero-title">Seu site pode<br className="hero-break" /> ser <em>melhor.</em></h1>
            <p>Descubra problemas, entenda suas prioridades e saiba como corrigir.</p>
          </div>
          <UrlForm />
        </section>
        <section id="escopo" className="coverage" aria-labelledby="coverage-title">
          <div className="coverage-intro">
            <h2 id="coverage-title">O que analisamos</h2>
            <p>Da velocidade de carregamento à clareza da experiência de quem visita seu site.</p>
          </div>
          <ul className="category-grid">
            {categories.map(({ icon, name, description }) => (
              <li key={icon}>
                <span className="category-icon"><Icon name={icon} size={19} /></span>
                <div><h3>{name}</h3><p>{description}</p></div>
              </li>
            ))}
          </ul>
        </section>
        <aside className="evidence-note">
          <span className="category-icon"><Icon name="report" /></span>
          <div>
            <h2>Evidências técnicas e recomendações</h2>
            <p>As ferramentas coletam evidências da página. A IA ajuda a interpretá-las e a priorizar correções.</p>
          </div>
        </aside>
      </main>
    </>
  );
}
