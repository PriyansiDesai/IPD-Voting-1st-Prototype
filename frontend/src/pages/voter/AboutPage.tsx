import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Atom, Binary, Blocks, BarChart3, CheckCircle2, FlaskConical, KeyRound, Lock, ReceiptText, ShieldCheck, UserCheck } from 'lucide-react';
import { Card, PageHeader, buttonClasses } from '../../components/ui';

const SECTIONS = [
  { id: 'journey', label: 'The journey of a vote' },
  { id: 'check', label: 'What you can check' },
  { id: 'modes', label: 'Two encryption modes' },
  { id: 'simulated', label: 'What’s simulated' },
];

const STEPS: Array<{ icon: ReactNode; title: string; plain: string; technical: ReactNode }> = [
  {
    icon: <UserCheck />,
    title: 'Checking you can vote',
    plain: 'We confirm you’re eligible for this session, that it’s open, and that you haven’t voted yet.',
    technical: 'A reservation row locks (session, voter) for up to 5 minutes; an Idempotency-Key makes retries safe and duplicates return 409.',
  },
  {
    icon: <Binary />,
    title: 'Preparing your ballot',
    plain: 'Your choice becomes a short binary number, and each bit is prepared as a qubit.',
    technical: (
      <>
        Choices are sorted by id; your choice’s position is written in ⌈log₂ n⌉ bits, most significant first (M3-v1). A Qiskit circuit applies an X gate to each 1-bit. With 15
        candidates that’s 4 qubits.
      </>
    ),
  },
  {
    icon: <Atom />,
    title: 'Securing your vote',
    plain: 'A fresh secret key is created with the BB84 quantum key exchange. If anyone listens in, the key exchange notices and stops.',
    technical: (
      <>
        Sender and receiver pick random bases (+ or ×) for about 8,000 qubits and keep the ~4,000 where bases matched. A 25% sample is compared: honest noise gives ~2% errors, an
        intercept-and-resend eavesdropper ~25%. Above <strong>11%</strong> the exchange aborts and nothing is stored. Otherwise errors are reconciled and privacy amplification
        (Toeplitz hashing, finite-key bound) leaves a 256-bit key. Every classical message is authenticated with a Wegman–Carter MAC.
      </>
    ),
  },
  {
    icon: <Lock />,
    title: 'Encrypting your ballot',
    plain: 'The bits of your choice are encrypted with that key before anything is saved.',
    technical: 'HKDF-SHA256 derives the ballot key, then Fernet (AES-128-CBC + HMAC-SHA256). In post-quantum mode: ML-KEM-768 → HKDF-SHA256 → AES-256-GCM bound to the session.',
  },
  {
    icon: <Blocks />,
    title: 'Recording it on the ledger',
    plain: 'The encrypted ballot is added as a new block that carries the fingerprint of the block before it.',
    technical: 'Block hash = SHA-256(index | timestamp | previous hash | ciphertext). Editing any stored ballot changes its hash and breaks every later link.',
  },
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24">
      <h2 id={`${id}-title`} className="mb-5 text-2xl font-semibold tracking-tight">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Explains the technology behind QuantumVote (fully technical, decision F5). */
export default function AboutPage() {
  return (
    <>
      <PageHeader
        title="How QuantumVote works"
        description="What happens to your vote between pressing “Cast my vote” and seeing your receipt — and what this prototype only simulates."
      />

      <div className="grid gap-10 lg:grid-cols-[13rem_1fr]">
        {/* On this page */}
        <nav aria-label="On this page" className="hidden lg:block">
          <ul className="sticky top-24 space-y-1 border-l border-line">
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className="-ml-px block border-l border-transparent py-1.5 pl-4 text-sm text-ink-muted transition-colors hover:border-accent hover:text-ink">
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-16">
          <Section id="journey" title="The journey of a vote">
            <ol className="relative space-y-4">
              {STEPS.map((step, i) => (
                <li key={step.title}>
                  <Card className="flex gap-5">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-accent-ink [&_svg]:h-5 [&_svg]:w-5">{step.icon}</span>
                    <div className="min-w-0">
                      <p className="text-xs font-medium uppercase tracking-wider text-ink-faint">Step {i + 1}</p>
                      <h3 className="mt-1 text-lg font-semibold">{step.title}</h3>
                      <p className="mt-1 text-ink-muted">{step.plain}</p>
                      <p className="mt-3 rounded-2xl bg-surface-2 p-4 text-sm leading-relaxed text-ink-muted">{step.technical}</p>
                    </div>
                  </Card>
                </li>
              ))}
            </ol>
          </Section>

          <Section id="check" title="What you can check">
            <div className="grid gap-4 md:grid-cols-3">
              {[
                { icon: <ReceiptText />, title: 'Your receipt', text: 'Proves your encrypted ballot was recorded, and in which block. It never contains your choice.', to: '/sessions', cta: 'My sessions' },
                { icon: <ShieldCheck />, title: 'Verification', text: 'Paste a receipt ID to confirm the block exists and every hash in the chain still matches.', to: '/verify', cta: 'Verify a vote' },
                { icon: <BarChart3 />, title: 'Results', text: 'Published only after voting closes, so they can’t influence anyone still voting.', to: '/sessions', cta: 'Closed sessions' },
              ].map((c) => (
                <Card key={c.title} className="flex flex-col">
                  <span className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 text-accent [&_svg]:h-5 [&_svg]:w-5">{c.icon}</span>
                  <h3 className="mt-4 font-semibold">{c.title}</h3>
                  <p className="mt-1 flex-1 text-sm text-ink-muted">{c.text}</p>
                  <Link to={c.to} className={buttonClasses({ variant: 'secondary', size: 'sm', className: 'mt-5 self-start' })}>
                    {c.cta}
                  </Link>
                </Card>
              ))}
            </div>
          </Section>

          <Section id="modes" title="Two encryption modes">
            <Card padded={false} className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[36rem] text-sm">
                  <caption className="sr-only">Comparison of the two encryption modes</caption>
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-ink-muted">
                      <th scope="col" className="p-4 font-medium" />
                      <th scope="col" className="p-4 font-medium">Quantum key exchange</th>
                      <th scope="col" className="p-4 font-medium">Post-quantum encryption</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/70">
                    {[
                      ['Key comes from', 'Simulated BB84 QKD, per vote', 'NIST FIPS 203 ML-KEM-768, election key per session'],
                      ['Ballot cipher', 'Fernet (AES-128-CBC + HMAC-SHA256)', 'AES-256-GCM, bound to the session'],
                      ['Who can decrypt', 'Holder of the per-vote key', 'Only the offline tally key (never on the server)'],
                      ['Best for', 'Showing quantum key exchange and eavesdropper detection', 'Real, countable elections'],
                    ].map(([k, a, b]) => (
                      <tr key={k}>
                        <th scope="row" className="p-4 text-left font-medium text-ink-muted">
                          {k}
                        </th>
                        <td className="p-4">{a}</td>
                        <td className="p-4">{b}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <p className="mt-3 flex items-center gap-2 text-sm text-ink-muted">
              <KeyRound className="h-4 w-4 text-accent" /> Neither mode silently falls back to the other, and their keys are never mixed.
            </p>
          </Section>

          <Section id="simulated" title="What’s simulated in this prototype">
            <Card striped>
              <ul className="space-y-4 text-sm">
                {[
                  ['BB84 runs in software.', 'It models the protocol and its security analysis; there is no physical quantum channel.'],
                  ['Votes are not anonymous.', 'The system records who voted (never how), and receipts can be linked to a voter. Anonymous ballots are future research.'],
                  ['Keys are files, not hardware.', 'Election keys are passphrase-protected files, not an HSM or split between several trustees.'],
                  ['This web app runs on sample data.', 'Everything you see — voters, sessions, votes — is generated in your browser. Nothing is sent to a server.'],
                ].map(([title, text]) => (
                  <li key={title} className="flex gap-3">
                    <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                    <span>
                      <span className="font-medium text-ink">{title}</span> <span className="text-ink-muted">{text}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
            <p className="mt-4 flex items-center gap-2 text-sm text-ink-muted">
              <CheckCircle2 className="h-4 w-4 text-success" /> Full design: docs/MASTER_PLAN.md in the project repository.
            </p>
          </Section>
        </div>
      </div>
    </>
  );
}
