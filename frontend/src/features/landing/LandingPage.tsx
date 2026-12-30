import { ArrowUpRight, Terminal } from 'lucide-react'
import { Link } from 'react-router'
import { BrandMark } from '@/components/brand/BrandMark'

export function LandingPage() {
  return <main className="trace-grid min-h-screen overflow-hidden bg-background text-foreground">
    <header className="relative z-10 border-b border-border/70 bg-background/85 backdrop-blur">
      <nav className="mx-auto flex h-[72px] max-w-[1240px] items-center justify-between px-5 sm:px-8" aria-label="Main navigation">
        <Link to="/" className="flex items-center gap-2.5 text-[17px] font-bold tracking-[-0.04em] text-foreground"><BrandMark className="size-8 text-brand" />ApiTrace</Link>
        <div className="flex items-center gap-5 sm:gap-8">
          <a href="#setup" className="text-sm font-medium text-slate-400 transition-colors hover:text-foreground">Docs</a>
          <Link to="/signup" className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary-hover sm:px-5 sm:text-sm">Get Started <ArrowUpRight className="size-4" /></Link>
        </div>
      </nav>
    </header>

    <section className="relative mx-auto flex max-w-[1120px] flex-col items-center px-5 pb-20 pt-20 text-center sm:px-8 sm:pt-28 lg:pt-32">
      <div className="pointer-events-none absolute left-1/2 top-12 -z-0 h-[420px] w-[min(90vw,900px)] -translate-x-1/2 rounded-full bg-brand/[0.06] blur-[110px]" />
      <p className="relative mb-5 inline-flex items-center gap-2 rounded-full border border-border bg-card/80 px-3 py-1.5 text-[11px] font-medium text-slate-400"><span className="size-1.5 rounded-full bg-brand" /> API performance, in focus</p>
      <h1 className="relative max-w-[1020px] text-[clamp(2.8rem,7.4vw,5.5rem)] font-extrabold leading-[0.98] tracking-[-0.02em] text-foreground">
        <span className="block">Know what&apos;s slow</span>
        <span className="block text-brand">before your users do</span>
      </h1>
      <p className="relative mt-7 max-w-[620px] text-base leading-7 text-slate-400 sm:text-lg sm:leading-8">Monitor performance, understand request patterns, and catch API issues before they affect your users.</p>

      <div id="setup" className="relative mt-14 w-full max-w-[820px] overflow-hidden rounded-2xl border border-border bg-card/95 text-left shadow-2xl shadow-black/40 sm:mt-20">
        <div className="flex h-12 items-center justify-between border-b border-border px-4 sm:px-6">
          <div className="flex items-center gap-2" aria-hidden="true"><span className="size-2.5 rounded-full bg-danger/80" /><span className="size-2.5 rounded-full bg-warning/80" /><span className="size-2.5 rounded-full bg-success/80" /></div>
          <div className="flex items-center gap-2 text-xs text-slate-500"><Terminal className="size-3.5 text-brand" /><span>apitrace_setup</span></div>
          <span className="w-10" />
        </div>
        <pre className="overflow-x-auto px-5 py-6 font-mono text-[11px] leading-[1.9] text-slate-300 sm:px-8 sm:py-8 sm:text-sm"><code><span className="text-slate-500">// Install the SDK</span>{'\n'}<span className="text-foreground">npm install apitrace-sdk</span>{'\n\n'}<span className="text-slate-500">// Add request monitoring to your Express app</span>{'\n'}<span className="text-violet">import</span> {'{ apiTracker }'} <span className="text-violet">from</span> <span className="text-success">&apos;apitrace-sdk&apos;</span>{'\n\n'}<span className="text-slate-400">app.use(</span>{'\n'}{'  '}<span className="text-brand">apiTracker</span>({'{'}{'\n'}{'    '}apiKey: process.env.MONITOR_API_KEY,{ '\n'}{'    '}trackerUrl: <span className="text-success">&apos;http://127.0.0.1:4000&apos;</span>{'\n'}{'  }'}),{'\n'}<span className="text-slate-400">)</span></code></pre>
      </div>
    </section>
  </main>
}
