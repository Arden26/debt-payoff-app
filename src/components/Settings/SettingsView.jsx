import { Check, Moon, Sun, MonitorSmartphone, Sparkles } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.jsx';
import { useTheme } from '../../hooks/useTheme.js';
import { THEMES } from '../../themes/themes.js';
import { ReminderSettings } from '../Shared/ReminderSettings.jsx';
import { DataPanel, SyncBadge } from '../Layout/Sidebar.jsx';
import { BrandMark } from '../Layout/Brand.jsx';
import { cn } from '../../lib/utils.js';
import { PageHeader } from '../ui/layout.jsx';
import { BankConnections } from '../Bank/BankConnections.jsx';
import { AccountSection } from './AccountSection.jsx';
import { IncomeModeSection } from './IncomeModeSection.jsx';
import { WhatsNewButton } from '../WhatsNew/WhatsNew.jsx';

const MODES = [
  { id: 'light', label: 'Light', Icon: Sun },
  { id: 'dark', label: 'Dark', Icon: Moon },
  { id: 'system', label: 'Auto', Icon: MonitorSmartphone },
];

export function SettingsView() {
  const { state, dispatch, dbStatus } = useFinance();
  const { mode, style, setMode, setStyle } = useTheme();
  const aiEnabled = Boolean(state.settings.aiEnabled);

  return (
    <div className="space-y-8">
      <PageHeader title="Settings" />

      <AccountSection />

      <WhatsNewButton />

      <IncomeModeSection />

      <BankConnections />

      {/* ── Appearance ─────────────────────────────────────────── */}
      <section className="space-y-4">
        <div className="flex items-end justify-between gap-3 px-1">
          <div>
            <h2 className="eyebrow !font-mono">Appearance</h2>
            <p className="text-sm text-muted-foreground mt-1">Built into the app, so every style works offline.</p>
          </div>
        </div>

        <a
          href="#/studio"
          className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-card px-4 py-3.5 transition-colors hover:border-foreground/30"
        >
          <span>
            <span className="block text-sm font-semibold text-foreground">Preview three new designs</span>
            <span className="block text-sm text-muted-foreground mt-0.5">Tide, Envelope and Aura, shown on your own numbers. Nothing changes until you pick one.</span>
          </span>
          <span aria-hidden="true" className="text-lg text-muted-foreground">›</span>
        </a>

        <div role="radiogroup" aria-label="Light or dark" className="seg inline-flex rounded-full border border-border bg-card/60 p-1 gap-1">
          {MODES.map(({ id, label, Icon }) => (
            <button
              key={id}
              role="radio"
              aria-checked={mode === id}
              onClick={() => setMode(id)}
              className={cn(
                'seg-item flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm transition-colors',
                mode === id ? 'bg-primary text-primary-foreground font-semibold' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>

        <div role="radiogroup" aria-label="Style" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {THEMES.map((t) => (
            <StyleCard key={t.id} theme={t} selected={style === t.id} onSelect={() => setStyle(t.id)} />
          ))}
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-2 lg:items-start">
      <div className="space-y-8 min-w-0">
      {/* ── AI coach ───────────────────────────────────────────── */}
      <section className="space-y-3">
        <h2 className="eyebrow !font-mono px-1">AI money coach</h2>
        <div className="card p-4 flex items-start gap-4">
          <Sparkles className="w-5 h-5 text-attention shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-foreground">Suggestions to cut costs and pay off debt</p>
            <p className="text-xs text-muted-foreground mt-1">
              Sends a summary (category totals, top merchants, debts) to Cloudflare Workers AI when you ask for a plan
              or auto-categorize an import. Off means nothing is ever sent.
            </p>
          </div>
          <Switch
            checked={aiEnabled}
            label="AI money coach"
            onChange={(v) => dispatch({ type: 'UPDATE_SETTINGS', payload: { aiEnabled: v } })}
          />
        </div>
      </section>

      {/* ── Reminders ──────────────────────────────────────────── */}
      <section className="space-y-3">
        <h2 className="eyebrow !font-mono px-1">Reminders</h2>
        <div className="card p-4">
          <ReminderSettings inline />
        </div>
      </section>

      </div>

      {/* ── Backup & sync ──────────────────────────────────────── */}
      <section className="space-y-3 min-w-0">
        <div className="flex items-center justify-between px-1">
          <h2 className="eyebrow !font-mono">Backup & sync</h2>
          <SyncBadge status={dbStatus} />
        </div>
        <div className="card overflow-hidden">
          <DataPanel onClose={() => {}} full />
        </div>
      </section>
      </div>
    </div>
  );
}

/**
 * A live sample of a style: the wrapper sets data-theme, so everything inside renders with that
 * style's own colours, fonts, corners and borders (in the current light/dark mode).
 */
function StyleCard({ theme, selected, onSelect }) {
  return (
    <button
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        'text-left rounded-2xl p-1 transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring',
        selected ? 'ring-2 ring-primary' : 'ring-1 ring-border hover:ring-foreground/30'
      )}
    >
      <div
        data-theme={theme.id}
        className="rounded-xl overflow-hidden bg-background text-foreground font-sans"
        style={{ backgroundImage: 'var(--bg-image)' }}
      >
        <div className="p-3.5 space-y-3">
          <div className="preview-band flex items-center justify-between -mx-1.5 -mt-1.5 px-1.5 py-1.5">
            <div className="flex items-center gap-1.5">
              <BrandMark className="w-5 h-5" />
              <span className="font-display text-[15px] leading-none">
                Finance<span className="font-hand text-peach-500 ml-0.5">OS</span>
              </span>
            </div>
            {selected && (
              <span className="w-5 h-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
                <Check className="w-3 h-3" strokeWidth={3} />
              </span>
            )}
          </div>

          <div className="rounded-2xl border border-border bg-card shadow-sm p-3 space-y-2.5">
            <div className="eyebrow !text-[9px]">Left this month</div>
            <div className="font-display text-2xl leading-none">$1,130</div>
            <div className="flex gap-[3px] h-1.5">
              <div className="rounded-l-full bg-income" style={{ width: '60%' }} />
              <div className="rounded-r-full bg-expense flex-1" />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono text-attention border border-attention/50 bg-attention/10 rounded-full px-2 py-0.5 uppercase tracking-wider">
                Due today
              </span>
              <span className="rounded-full bg-primary text-primary-foreground text-[11px] font-semibold px-3 py-1">Add</span>
            </div>
          </div>
        </div>
      </div>
      <div className="px-2.5 pt-2.5 pb-2">
        <div className="text-sm font-semibold text-foreground">{theme.name}</div>
        <div className="text-xs text-muted-foreground">{theme.description}</div>
      </div>
    </button>
  );
}

function Switch({ checked, onChange, label }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative w-11 h-6 rounded-full shrink-0 transition-colors border',
        checked ? 'bg-primary border-primary' : 'bg-muted border-border'
      )}
    >
      <span
        className={cn(
          'absolute top-1/2 -translate-y-1/2 w-4 h-4 rounded-full transition-all',
          checked ? 'left-[calc(100%-1.25rem)] bg-primary-foreground' : 'left-1 bg-muted-foreground'
        )}
      />
    </button>
  );
}
