import { Zap } from "lucide-react";
import Navbar from "@/components/Navbar";

export default function Home() {
  return (
    <main className="home">
      <Navbar />
      <section className="hero home-hero">
        <div className="eyebrow"><Zap size={15} /> AI POWERED DEVELOPER PLATFORM</div>
        <h1>Understand your backend.<br /><span>Transform your code.</span></h1>
        <p>Analyze backend projects with measurable static checks and convert applications into your target stack using multi-provider AI orchestration.</p>
      </section>
    </main>
  );
}
