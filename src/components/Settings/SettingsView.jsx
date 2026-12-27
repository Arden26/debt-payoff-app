import { Check, Moon, Sun, MonitorSmartphone, Sparkles } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.jsx';
import { useFinance } from '../../context/FinanceContext.jsx';
import { useTheme } from '../../hooks/useTheme.js';
import { THEMES } from '../../themes/themes.js';
import { ReminderSettings } from '../Shared/ReminderSettings.jsx';
import { DataPanel } from '../Layout/DataPanel.jsx';
import { BrandMark } from '../Layout/Brand.jsx';
import { cn } from '../../lib/utils.js';
import { PageHeader } from '../ui/layout.jsx';
import { BankConnections } from '../Bank/BankConnections.jsx';
import { WalletTaps } from '../Bank/WalletTaps.jsx';
import { EmailAlerts } from '../Bank/EmailAlerts.jsx';
import { AccountSection } from './AccountSection.jsx';
import { IncomeModeSection } from './IncomeModeSection.jsx';
import { WhatsNewButton } from '../WhatsNew/WhatsNew.jsx';
import { AgentApps } from './AgentApps.jsx';
import { HolidaySection } from './HolidaySection.jsx';
import { Switch } from './Switch.jsx';
import { FoldRow } from './FoldRow.jsx';
import { OpenOutside } from '../Shared/OpenOutside.jsx';
import { embedded } from '../../lib/embedded.js';
import { AiPicker } from '../AI/AiPicker.jsx';
import { useAiEngine } from '../../hooks/useAiEngine.js';
import { ReadAheadSwitch } from '../AI/ReadAheadSwitch.jsx';

const MODES = [
  { id: 'light', label: 'Light', Icon: Sun },
  { id: 'dark', label: 'Dark', Icon: Moon },
  { id: 'system', label: 'Auto', Icon: MonitorSmartphone },
];

const SYNC_TEXT = { connected: 'Synced', connecting: 'Syncing', too_large: 'Not saved', server_error: 'Server unavailable' };

function remindersValue({ notificationsEnabled, reminderDaysBefore }) {
  const allowed = typeof Notification !== 'undefined' && Notification.permission === 'granted';
  if (!notificationsEnabled || !allowed) return 'Off';
  const days = reminderDaysBefore ?? 3;
  return `On · ${days} day${days === 1 ? '' : 's'} before`;
}

export function SettingsView({ onNavigate }) {
  const { state, dispatch, dbStatus } = useFinance();
  const { mode, style, setMode, setStyle } = useTheme();
  const { engine: aiEngine } = useAiEngine();
  const aiEnabled = Boolean(state.settings.aiEnabled);
  const { account } = useAuth();
  const cloud = Boolean(account?.cloud ?? account?.admin);
  const framed = embedded(); // some sections then open in their own tab (lib/embedded.js)

  return (
    <div className="space-y-8">
      <PageHeader title="Settings" />

      {/* ── Appearance ─────────────────────────────────────────── */}
      <section className="space-y-4">
        <div className="flex items-end justify-between gap-3 px-1">
          <div>
            <h2 className="eyebrow !font-mono">Appearance</h2>
          </div>
        </div>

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

        <FoldRow className="card px-4 py-2" title="Style" value={THEMES.find((t) => t.id === style)?.name}>
          <div role="radiogroup" aria-label="Style" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 pb-2">
            {THEMES.map((t) => (
              <StyleCard key={t.id} theme={t} selected={style === t.id} onSelect={() => setStyle(t.id)} />
            ))}
          </div>
        </FoldRow>
      </section>

      <HolidaySection />

      <IncomeModeSection />

      {/* ── Reminders ──────────────────────────────────────────── */}
      <section>
        {framed ? <OpenOutside className="card" title="Payment reminders" /> : (
          <FoldRow className="card px-4 py-2" title="Payment reminders" value={remindersValue(state.settings)}>
            <ReminderSettings inline />
          </FoldRow>
        )}
      </section>

      {/* ── Connections: banks, emails, Apple Pay, agent apps ─── */}
      <div className="space-y-3 empty:hidden">
        <h2 className="eyebrow !font-mono px-1">Connections</h2>
        {framed ? <OpenOutside className="card" title="Banks, bank emails and other connections" /> : (
          <>
            <BankConnections />
            <EmailAlerts />
            <WalletTaps />
            <AgentApps />
          </>
        )}
      </div>

      {/* ── AI help ────────────────────────────────────────────── */}
      <section className="space-y-3">
        <h2 className="eyebrow !font-mono px-1">AI help</h2>
        <div className="card p-4 flex items-start gap-4">
          <Sparkles className="w-5 h-5 text-attention shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-foreground">Answers in its own words, and import sorting</p>
            <p className="text-xs text-muted-foreground mt-1">
              {aiEngine === 'apple'
                ? 'Worked out on your iPhone when you ask the assistant something or sort an import. Nothing is sent to an AI.'
                : aiEngine === 'cloud'
                  ? 'Sends a summary of your money to a cloud AI when you ask the assistant something, or merchant names when you sort an import. Off means nothing is ever sent.'
                  : `Sends a summary of your money to the app owner’s private server${cloud ? ', or Cloudflare Workers AI,' : ''} when you ask the assistant something, or merchant names when you sort an import. Off means nothing is ever sent.`}
              {' '}The money coach on Plan doesn’t use it.
            </p>
          </div>
          <Switch
            checked={aiEnabled}
            label="AI help"
            onChange={(v) => dispatch({ type: 'UPDATE_SETTINGS', payload: { aiEnabled: v } })}
          />
        </div>
        <AiPicker className="card px-4 pt-4 pb-1" />
        <ReadAheadSwitch className="card p-4" />
      </section>

      {/* ── Backup & sync ──────────────────────────────────────── */}
      <section className="min-w-0">
        {framed ? <OpenOutside className="card" title="Backup & sync" /> : (
          <FoldRow className="card px-4 py-2" title="Backup & sync" value={`${SYNC_TEXT[dbStatus] ?? 'Saved on this device'} · export, restore, erase`}>
            <div className="-mx-4 -mb-2 border-t border-border">
              <DataPanel onClose={() => {}} full />
            </div>
          </FoldRow>
        )}
      </section>
      <WhatsNewButton />

      <AccountSection onNavigate={onNavigate} />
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
              <span className="text-xs font-mono text-attention border border-attention/50 bg-attention/10 rounded-full px-2 py-0.5 uppercase tracking-wider">
                Due today
              </span>
              <span className="rounded-full bg-primary text-primary-foreground text-xs font-semibold px-3 py-1">Add</span>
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
