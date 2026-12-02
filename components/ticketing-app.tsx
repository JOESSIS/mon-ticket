'use client'

import { useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Lock,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  Search,
  Shirt,
  X,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import type {
  PassType,
  PaymentProvider,
  TicketRecord,
} from '@/lib/tickets'

const POSTER_SRC = '/events/highlight-2026-poster.jpg'
const LOGO_SRC = '/logo-monticket.jpg'

type View = 'event' | 'ticket'

const prices: Record<PassType, number> = { standard: 3000, vip: 5000 }
const formatPrice = (amount: number) =>
  `${new Intl.NumberFormat('fr-FR').format(amount)} F CFA`

const PROVIDERS: { id: PaymentProvider; label: string }[] = [
  { id: 'wave', label: 'Wave' },
  { id: 'orange', label: 'Orange Money' },
  { id: 'mtn', label: 'MTN MoMo' },
  { id: 'moov', label: 'Moov Money' },
]

function Brand() {
  return (
    <a className="brand" href="#top" aria-label="MonTicket, accueil">
      <img src={LOGO_SRC} alt="MonTicket" className="brand-logo" />
      <span>MonTicket</span>
    </a>
  )
}

function StatusBadge({
  status,
  checkedIn,
}: {
  status: TicketRecord['status']
  checkedIn?: boolean
}) {
  if (checkedIn) {
    return (
      <span className="status-badge is-checkedin">
        <CheckCircle2 size={10} /> Scanné / Entré
      </span>
    )
  }
  if (status === 'confirmed') {
    return (
      <span className="status-badge is-confirmed">
        <CheckCircle2 size={10} /> Billet Validé
      </span>
    )
  }
  if (status === 'cancelled') {
    return <span className="status-badge is-cancelled">Paiement échoué / Annulé</span>
  }
  return (
    <span className="status-badge is-pending">
      En attente de paiement
    </span>
  )
}

function Tabs({
  view,
  onChange,
}: {
  view: View
  onChange: (value: View) => void
}) {
  return (
    <nav className="preview-tabs" aria-label="Navigation des vues">
      <span className="preview-label">NAVIGATION</span>
      <button
        className={view === 'event' ? 'preview-tab is-active' : 'preview-tab'}
        onClick={() => onChange('event')}
      >
        1. Événement &amp; Pass
      </button>
      <button
        className={view === 'ticket' ? 'preview-tab is-active' : 'preview-tab'}
        onClick={() => onChange('ticket')}
      >
        2. Billet PDF
      </button>
    </nav>
  )
}

function Header({ onFindTicket }: { onFindTicket: () => void }) {
  return (
    <header className="site-header">
      <div className="header-inner">
        <Brand />
        <div className="header-actions">
          <button className="header-ticket" onClick={onFindTicket}>
            Retrouver mon billet
          </button>
          <a className="header-cta" href="#passes">
            Prendre mon Pass
          </a>
        </div>
      </div>
    </header>
  )
}

function PaymentModal({
  total,
  name,
  phone,
  quantities,
  onClose,
  onSuccess,
}: {
  total: number
  name: string
  phone: string
  quantities: Record<PassType, number>
  onClose: () => void
  onSuccess: (ticket: TicketRecord) => void
}) {
  const [provider, setProvider] = useState<PaymentProvider>('wave')
  const [otp, setOtp] = useState('')
  const [step, setStep] = useState<'select' | 'awaiting'>('select')
  const [isInitiating, setIsInitiating] = useState(false)
  const [isVerifying, setIsVerifying] = useState(false)
  const [isRetrying, setIsRetrying] = useState(false)
  const [paymentFailed, setPaymentFailed] = useState(false)
  const [createdTicket, setCreatedTicket] = useState<TicketRecord | null>(null)
  const [paymentData, setPaymentData] = useState<{
    id: string
    status: string
    checkout_url?: string
    instructions?: string
    message?: string
    simulated?: boolean
  } | null>(null)
  const [err, setErr] = useState('')

  // Clé d'idempotence unique par intention de paiement (réutilisée en cas de retry réseau)
  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `hl26-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  )

  const handleInitiateSasPay = async (e: React.FormEvent) => {
    e.preventDefault()
    if (provider === 'orange' && otp.trim().length < 4) {
      setErr(
        'Composez #144*82# puis choisissez l’option 2 sur votre téléphone Orange Money et saisissez le code OTP reçu.'
      )
      return
    }
    setIsInitiating(true)
    setErr('')
    setPaymentFailed(false)
    try {
      const res = await fetch('/api/saspay/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          name,
          phone,
          quantities,
          existingReference: createdTicket?.reference,
          idempotencyKey: idempotencyKeyRef.current,
          otp: provider === 'orange' ? otp.trim() : undefined,
        }),
      })
      const json = await res.json()

      if (!res.ok || !json.success || !json.ticket) {
        setErr(
          json?.error?.message ||
            'Impossible de lancer le paiement SasPay. Vérifiez votre numéro ou réessayez.'
        )
        setIsInitiating(false)
        return
      }

      setCreatedTicket(json.ticket as TicketRecord)
      setPaymentData({
        ...json.data,
        simulated: Boolean(json.simulated),
      })
      setStep('awaiting')

      // Conformément au skill SasPay : si checkout_url est non vide (ex. Wave / Orange Money), ouvrir la page
      if (json.data?.checkout_url) {
        window.open(json.data.checkout_url, '_blank', 'noopener,noreferrer')
      }
    } catch (error) {
      console.error('Erreur initialisation SasPay:', error)
      setErr('Erreur réseau lors de la connexion à SasPay.')
    } finally {
      setIsInitiating(false)
    }
  }

  const handleVerifyPayment = async (simulateSuccess = false) => {
    if (!paymentData || !createdTicket) return
    setIsVerifying(true)
    setErr('')
    try {
      const url = `/api/saspay/verify?paymentId=${encodeURIComponent(
        paymentData.id
      )}&reference=${encodeURIComponent(createdTicket.reference)}${
        simulateSuccess ? '&simulateSuccess=true' : ''
      }`
      const res = await fetch(url)
      const json = await res.json()

      if (!res.ok || !json.success) {
        setErr(
          json?.error?.message ||
            'Impossible de vérifier la transaction SasPay pour le moment.'
        )
        return
      }

      const status = String(json.data?.status || '').toUpperCase()
      if (status === 'SUCCESS') {
        const confirmedTicket: TicketRecord = json.ticket || {
          ...createdTicket,
          status: 'confirmed',
        }
        onSuccess(confirmedTicket)
      } else if (status === 'FAILED') {
        setPaymentFailed(true)
        setErr('Le paiement a échoué ou a été refusé par l’opérateur.')
      } else {
        setErr(
          'Paiement toujours en attente (PENDING). Finalisez le paiement sur votre téléphone ou la page SasPay puis revérifiez.'
        )
      }
    } catch (error) {
      console.error('Erreur vérification SasPay:', error)
      setErr('Erreur lors de la vérification du statut SasPay.')
    } finally {
      setIsVerifying(false)
    }
  }

  const handleRetryPayment = async () => {
    if (!paymentData) return
    setIsRetrying(true)
    setErr('')
    try {
      const res = await fetch('/api/saspay/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentId: paymentData.id,
          idempotencyKey: `${idempotencyKeyRef.current}-retry`,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setErr(
          json?.error?.message || 'Impossible de relancer ce paiement SasPay.'
        )
        return
      }
      setPaymentFailed(false)
      if (json.data?.checkout_url) {
        setPaymentData((prev) =>
          prev ? { ...prev, checkout_url: json.data.checkout_url } : prev
        )
        window.open(json.data.checkout_url, '_blank', 'noopener,noreferrer')
      }
    } catch {
      setErr('Erreur réseau lors de la relance du paiement.')
    } finally {
      setIsRetrying(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <p className="eyebrow">PAIEMENT SÉCURISÉ SASPAY</p>
            <h3>
              {step === 'select'
                ? 'Choisissez votre réseau Mobile Money'
                : 'Validation du paiement Mobile Money'}
            </h3>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Fermer">
            <X size={14} />
          </button>
        </div>

        {step === 'select' ? (
          <form onSubmit={handleInitiateSasPay}>
            <label className="field-label">
              1. Sélectionnez votre opérateur en Côte d&apos;Ivoire
            </label>
            <div className="provider-grid">
              {PROVIDERS.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  className={
                    provider === p.id
                      ? 'provider-btn is-selected'
                      : 'provider-btn'
                  }
                  onClick={() => setProvider(p.id)}
                >
                  <span>{p.label}</span>
                </button>
              ))}
            </div>

            <div className="merchant-box">
              <small>RÉCAPITULATIF SASPAY</small>
              <strong>{formatPrice(total)}</strong>
              <p>
                Participant : <strong>{name}</strong> (+225 {phone})
                <br />
                Opérateur :{' '}
                <strong>
                  {PROVIDERS.find((p) => p.id === provider)?.label}
                </strong>
                <br />
                Votre billet officiel avec QR code sera débloqué et
                téléchargeable en PDF uniquement après confirmation du paiement
                (frais opérateur Mobile Money en sus).
              </p>
            </div>

            {provider === 'orange' && (
              <div style={{ marginBottom: 10 }}>
                <label className="field-label" htmlFor="orange-otp">
                  2. Code OTP Orange Money (obligatoire)
                </label>
                <p
                  style={{
                    margin: '0 0 6px',
                    color: '#f6c467',
                    fontSize: 8.5,
                    lineHeight: 1.5,
                  }}
                >
                  Sur votre téléphone, composez <strong>#144*82#</strong> puis
                  choisissez l&apos;option <strong>2</strong> pour obtenir votre
                  code de paiement.
                </p>
                <input
                  id="orange-otp"
                  className="buyer-input"
                  inputMode="numeric"
                  placeholder="Ex. 1234"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                />
              </div>
            )}

            {err && <p className="form-error">{err}</p>}

            <button
              type="submit"
              className="payment-button"
              disabled={isInitiating}
              style={{ marginTop: 12 }}
            >
              {isInitiating
                ? 'Connexion à SasPay en cours...'
                : `Payer ${formatPrice(total)} avec ${
                    PROVIDERS.find((p) => p.id === provider)?.label
                  }`}
            </button>
          </form>
        ) : (
          <div>
            <div className="merchant-box">
              <small>TRANSACTION SASPAY INITIALISÉE</small>
              <strong>
                Réf. Billet #{createdTicket?.reference} · {formatPrice(total)}
              </strong>
              <p>
                {paymentData?.instructions ||
                  `Veuillez finaliser le paiement Mobile Money sur le +225 ${phone} pour débloquer votre billet PDF.`}
              </p>
              {paymentData?.checkout_url && (
                <div style={{ marginTop: 10 }}>
                  <a
                    href={paymentData.checkout_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="button-primary"
                    style={{
                      width: '100%',
                      minHeight: 34,
                      textDecoration: 'none',
                    }}
                  >
                    <ExternalLink size={13} /> Ouvrir la page de paiement SasPay
                  </a>
                </div>
              )}
              {paymentData?.simulated && (
                <p
                  style={{
                    marginTop: 8,
                    padding: '6px 8px',
                    borderRadius: 4,
                    background: '#1c160c',
                    border: '1px solid #3e3017',
                    color: '#e5c07b',
                  }}
                >
                  {paymentData.message}
                </p>
              )}
            </div>

            {err && <p className="form-error">{err}</p>}

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                marginTop: 12,
              }}
            >
              {paymentFailed ? (
                <button
                  type="button"
                  className="payment-button"
                  disabled={isRetrying}
                  onClick={handleRetryPayment}
                >
                  {isRetrying
                    ? 'Relance du paiement...'
                    : 'Réessayer le paiement'}
                </button>
              ) : paymentData?.simulated ? (
                <button
                  type="button"
                  className="payment-button"
                  disabled={isVerifying}
                  onClick={() => handleVerifyPayment(true)}
                >
                  {isVerifying
                    ? 'Confirmation dans Supabase...'
                    : 'Simuler la confirmation SasPay (Mode Test)'}
                </button>
              ) : (
                <button
                  type="button"
                  className="payment-button"
                  disabled={isVerifying}
                  onClick={() => handleVerifyPayment(false)}
                >
                  {isVerifying
                    ? 'Vérification auprès de SasPay...'
                    : 'J’ai payé — Vérifier et débloquer mon billet PDF'}
                </button>
              )}

              <button
                type="button"
                className="btn-xs"
                style={{ padding: '9px', textAlign: 'center' }}
                onClick={onClose}
              >
                Fermer (vous pourrez retrouver votre billet après paiement)
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function LookupModal({
  onClose,
  onSelectTicket,
}: {
  onClose: () => void
  onSelectTicket: (ticket: TicketRecord) => void
}) {
  const [queryText, setQueryText] = useState('')
  const [results, setResults] = useState<TicketRecord[]>([])
  const [loading, setLoading] = useState(false)
  const [searched, setSearched] = useState(false)

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!queryText.trim()) return
    setLoading(true)
    try {
      const res = await fetch(
        `/api/tickets/lookup?q=${encodeURIComponent(queryText.trim())}`
      )
      const json = await res.json()
      setResults(Array.isArray(json.tickets) ? json.tickets : [])
      setSearched(true)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <p className="eyebrow">ESPACE PARTICIPANT</p>
            <h3>Retrouver mon billet</h3>
          </div>
          <button className="modal-close" onClick={onClose} aria-label="Fermer">
            <X size={14} />
          </button>
        </div>

        <form onSubmit={handleSearch}>
          <label className="field-label" htmlFor="lookup-input">
            Votre numéro de téléphone ou référence du billet (#SH26-XXXX)
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              id="lookup-input"
              className="buyer-input"
              placeholder="Ex. 07 00 00 00 00 ou SH26-0842"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              autoFocus
            />
            <button
              type="submit"
              className="button-primary"
              style={{ minHeight: 34, padding: '0 14px' }}
              disabled={loading}
            >
              <Search size={14} />
              {loading ? '...' : 'Chercher'}
            </button>
          </div>
        </form>

        <div className="lookup-list">
          {searched && results.length === 0 && (
            <p className="preview-note" style={{ padding: '14px 0' }}>
              Aucun billet trouvé pour « {queryText} ». Vérifiez votre numéro ou
              votre référence.
            </p>
          )}
          {results.map((t) => (
            <button
              key={t.reference}
              type="button"
              className="lookup-item"
              onClick={() => {
                onSelectTicket(t)
                onClose()
              }}
            >
              <div>
                <strong>
                  #{t.reference} — {t.name}
                </strong>
                <span>
                  {formatPrice(t.totalAmount)} · +225 {t.phone}
                </span>
              </div>
              <StatusBadge status={t.status} checkedIn={t.checkedIn} />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

function EventPage({
  onReserve,
  name,
  setName,
  phone,
  setPhone,
  quantities,
  setQuantities,
  onStartPayment,
  formError,
}: {
  onReserve: () => void
  name: string
  setName: (value: string) => void
  phone: string
  setPhone: (value: string) => void
  quantities: Record<PassType, number>
  setQuantities: (value: Record<PassType, number>) => void
  onStartPayment: () => void
  formError: string
}) {
  const total = useMemo(
    () =>
      quantities.standard * prices.standard + quantities.vip * prices.vip,
    [quantities]
  )
  const updateQuantity = (type: PassType, value: number) =>
    setQuantities({ ...quantities, [type]: Math.max(0, value) })

  return (
    <>
      <main className="event-page" id="top">
        <section className="event-hero">
          <div className="poster-frame">
            <img
              src={POSTER_SRC}
              alt="Affiche officielle de la Soirée Highlight 2026 — Élégance à l'Africaine, organisée par Bloom City Anagkazo"
            />
          </div>
          <div className="event-copy">
            <p className="eyebrow">BLOOM CITY ANAGKAZO PRÉSENTE</p>
            <h1>
              SOIRÉE
              <br />
              <span>HIGHLIGHT</span>
              <br />
              2026
            </h1>
            <p className="event-subtitle">
              Le dîner gala des distingués
              <br />
              <span>L&apos;élégance a son rendez-vous</span>
            </p>
            <p className="event-description">
              Une nuit exceptionnelle, une ambiance prestigieuse et des moments
              inoubliables vous attendent. Sortez vos plus belles tenues
              africaines et venez briller lors de cette soirée exceptionnelle.
            </p>
            <div className="event-facts">
              <div>
                <CalendarDays />
                <span>
                  <small>DATE</small>
                  <strong>Mardi 22 décembre 2026</strong>
                </span>
              </div>
              <div>
                <Clock3 />
                <span>
                  <small>HEURE</small>
                  <strong>À partir de 19H</strong>
                </span>
              </div>
              <div>
                <MapPin />
                <span>
                  <small>LIEU</small>
                  <strong>Kennedy, en face de la cité CAN</strong>
                </span>
              </div>
              <div style={{ padding: '10px 0' }}>
                <Shirt />
                <span>
                  <small>DRESS CODE</small>
                  <strong>ÉLÉGANCE À L&apos;AFRICAINE</strong>
                  <em className="dress-code-note">
                    Sortez vos plus belles tenues africaines et venez briller
                    lors de cette soirée exceptionnelle.
                  </em>
                </span>
              </div>
            </div>
            <div className="guest-line">
              <span className="guest-label">ARTISTE INVITÉ</span>
              <strong>Surprise !</strong>
            </div>
            <button className="button-primary hero-button" onClick={onReserve}>
              Choisir mon pass <span>↓</span>
            </button>
          </div>
        </section>

        <section className="booking-section" id="passes">
          <div className="booking-heading">
            <div>
              <p className="eyebrow">BILLETTERIE</p>
              <h2>Choisissez votre pass</h2>
            </div>
            <p>Réservez votre place pour le dîner gala.</p>
          </div>
          <div className="booking-layout">
            <div className="pass-options">
              {(['standard', 'vip'] as PassType[]).map((type) => (
                <article className="pass-card" key={type}>
                  <div className="pass-card-top">
                    <span className="pass-type">
                      {type === 'standard' ? 'PASS SINGLE' : 'PASS POUR DEUX'}
                    </span>
                    <strong>{formatPrice(prices[type])}</strong>
                  </div>
                  <p>
                    {type === 'standard'
                      ? 'Accès individuel au dîner gala Highlight 2026.'
                      : 'Ce pass est dédié à toute personne ayant un invité hors de BLOOM.'}
                  </p>
                  <div className="pass-bottom">
                    <span>Quantité</span>
                    <div className="quantity-control">
                      <button
                        onClick={() =>
                          updateQuantity(type, quantities[type] - 1)
                        }
                        aria-label={`Retirer un pass ${type}`}
                        disabled={quantities[type] === 0}
                      >
                        <Minus size={14} />
                      </button>
                      <output aria-live="polite">{quantities[type]}</output>
                      <button
                        onClick={() =>
                          updateQuantity(type, quantities[type] + 1)
                        }
                        aria-label={`Ajouter un pass ${type}`}
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
            <div className="buyer-card">
              <h3>Vos informations</h3>
              <label className="field-label" htmlFor="buyer-name">
                Nom complet
              </label>
              <input
                id="buyer-name"
                className="buyer-input"
                placeholder="Ex. Awa Koné"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <label className="field-label" htmlFor="buyer-phone">
                Numéro de téléphone
              </label>
              <div className="phone-field">
                <span>+225</span>
                <input
                  id="buyer-phone"
                  inputMode="tel"
                  placeholder="07 00 00 00 00"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                />
              </div>
              <div className="total-line">
                <span>Total</span>
                <strong>{formatPrice(total)}</strong>
              </div>
              {formError && <p className="form-error">{formError}</p>}
              <button
                className="payment-button"
                type="button"
                onClick={onStartPayment}
                disabled={total === 0}
              >
                Payer via Mobile Money
              </button>
              <p className="payment-note">
                Wave <i /> Orange Money <i /> MTN <i /> Moov
              </p>
              <p className="preview-note">
                Paiement sécurisé — votre billet PDF est débloqué dès
                confirmation.
              </p>
            </div>
          </div>
        </section>
      </main>
      <footer className="site-footer">
        <div>
          <span>Bloom City Anagkazo</span>
          <span>•</span>
          <span>SOIRÉE HIGHLIGHT 2026</span>
        </div>
        <Brand />
      </footer>
    </>
  )
}

function formatPassSummary(quantities: Record<PassType, number>): string {
  const parts: string[] = []
  if (quantities.vip > 0) {
    parts.push(
      `${quantities.vip}x PASS POUR DEUX (${formatPrice(prices.vip)})`
    )
  }
  if (quantities.standard > 0) {
    parts.push(
      `${quantities.standard}x PASS SINGLE (${formatPrice(prices.standard)})`
    )
  }
  if (parts.length === 0) return 'PASS 5 000 F CFA'
  return parts.join(' + ')
}

function TicketPreview({
  onBack,
  onGoToBooking,
  ticket,
  onTicketUpdated,
  fallbackName,
  fallbackQuantities,
}: {
  onBack: () => void
  onGoToBooking: () => void
  ticket: TicketRecord | null
  onTicketUpdated: (updated: TicketRecord) => void
  fallbackName: string
  fallbackQuantities: Record<PassType, number>
}) {
  const [checkingStatus, setCheckingStatus] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')

  const isPaid = Boolean(ticket && ticket.status === 'confirmed')
  const reference = ticket ? ticket.reference : 'APERÇU'
  const participantName =
    (ticket ? ticket.name : fallbackName).trim() || 'Nom du participant'
  const passLabel = ticket
    ? formatPassSummary(ticket.quantities)
    : formatPassSummary(fallbackQuantities)

  const handleRecheckPayment = async () => {
    if (!ticket || !ticket.transactionRef) return
    setCheckingStatus(true)
    setStatusMessage('')
    try {
      const res = await fetch(
        `/api/saspay/verify?paymentId=${encodeURIComponent(
          ticket.transactionRef
        )}&reference=${encodeURIComponent(ticket.reference)}`
      )
      const json = await res.json()
      const status = String(json?.data?.status || '').toUpperCase()
      if (res.ok && json.success && status === 'SUCCESS') {
        onTicketUpdated(json.ticket || { ...ticket, status: 'confirmed' })
      } else {
        setStatusMessage(
          'Votre paiement n’est pas encore confirmé. Veuillez finaliser votre transaction Mobile Money puis réessayer.'
        )
      }
    } catch {
      setStatusMessage('Impossible de vérifier le paiement pour le moment.')
    } finally {
      setCheckingStatus(false)
    }
  }

  return (
    <main className="ticket-preview">
      <button className="back-link" onClick={onBack}>
        <ArrowLeft size={15} /> Retour à l&apos;événement
      </button>
      <div className="ticket-heading">
        <p className="eyebrow">
          {isPaid
            ? 'VOTRE BILLET OFFICIEL'
            : ticket
              ? 'BILLET EN ATTENTE DE PAIEMENT'
              : 'APERÇU DU BILLET (NON PAYÉ)'}
        </p>
        <h1>Billet de la soirée</h1>
        {ticket && (
          <div style={{ marginTop: 10 }}>
            <StatusBadge status={ticket.status} checkedIn={ticket.checkedIn} />
          </div>
        )}
      </div>

      <article
        className={isPaid ? 'physical-ticket' : 'physical-ticket is-locked'}
      >
        <div className="ticket-topline">
          <span className="ticket-organizer">BLOOM CITY ANAGKAZO</span>
          <Brand />
        </div>
        <img
          className="ticket-photo"
          src={POSTER_SRC}
          alt="Affiche officielle de la Soirée Highlight 2026"
        />
        <div className="ticket-main">
          <div className="ticket-copy">
            <p className="ticket-kicker">LE DÎNER GALA DES DISTINGUÉS</p>
            <h2>
              SOIRÉE
              <br />
              <strong>HIGHLIGHT 2026</strong>
            </h2>
            <div className="ticket-facts">
              <span>
                <CalendarDays /> Mardi 22 décembre 2026
              </span>
              <span>
                <Clock3 /> Dès 19H
              </span>
              <span>
                <MapPin /> Kennedy, en face de la cité CAN
              </span>
              <span>
                <Shirt /> ÉLÉGANCE À L&apos;AFRICAINE
              </span>
            </div>
          </div>
          <div className="qr-wrap">
            {isPaid ? (
              <>
                <div className="qr-box">
                  <QRCodeSVG
                    value={`mon-ticket:${reference}`}
                    size={128}
                    level="H"
                    includeMargin
                    aria-label={`QR code du billet ${reference}`}
                  />
                </div>
                <span>RÉFÉRENCE DU BILLET</span>
                <strong>#{reference}</strong>
              </>
            ) : (
              <>
                <div className="qr-locked">
                  <Lock size={24} />
                  <span>
                    QR CODE VERROUILLÉ
                    <br />
                    Paiement requis
                  </span>
                </div>
                <span>STATUT</span>
                <strong>NON PAYÉ</strong>
              </>
            )}
          </div>
        </div>
        <div className="ticket-perforation" />
        <div className="ticket-bottom">
          <div>
            <small>PARTICIPANT</small>
            <strong>{participantName}</strong>
            {ticket && (
              <small style={{ color: '#a1a1aa' }}>+225 {ticket.phone}</small>
            )}
          </div>
          <div>
            <small>CATÉGORIE DU PASS</small>
            <strong className="ticket-pass">{passLabel}</strong>
            {ticket && isPaid && (
              <small style={{ color: '#a1a1aa' }}>
                Payé : {formatPrice(ticket.totalAmount)} (
                {ticket.paymentProvider.toUpperCase()})
              </small>
            )}
          </div>
        </div>
        <div className="ticket-ribbon">
          SOIRÉE HIGHLIGHT · 22 DÉCEMBRE 2026
        </div>
      </article>

      <div className="ticket-actions">
        {isPaid ? (
          <>
            <button
              className="button-primary download-button"
              onClick={() => window.print()}
            >
              <ArrowDownToLine size={17} /> Télécharger mon billet (PDF)
            </button>
            <p>
              Choisissez « Enregistrer au format PDF » dans la fenêtre
              d’impression. Conservez votre référence{' '}
              <strong>#{reference}</strong>.
            </p>
          </>
        ) : (
          <div className="locked-ticket-notice">
            <strong>
              <Lock
                size={13}
                style={{ display: 'inline', verticalAlign: '-2px', marginRight: 5 }}
              />
              Téléchargement verrouillé — Paiement non confirmé
            </strong>
            {ticket ? (
              <>
                Votre réservation <strong>#{ticket.reference}</strong> est en
                attente de paiement. Le téléchargement du billet PDF et le QR
                code officiel seront débloqués automatiquement dès confirmation
                du paiement.
                {statusMessage && (
                  <p className="form-error" style={{ marginTop: 8 }}>
                    {statusMessage}
                  </p>
                )}
                <div style={{ marginTop: 10 }}>
                  <button
                    type="button"
                    className="button-primary"
                    style={{ width: '100%' }}
                    disabled={checkingStatus}
                    onClick={handleRecheckPayment}
                  >
                    <RefreshCw size={14} />{' '}
                    {checkingStatus
                      ? 'Vérification en cours...'
                      : 'Vérifier mon paiement'}
                  </button>
                </div>
              </>
            ) : (
              <>
                Vous visualisez un simple aperçu. Veuillez choisir votre pass et
                effectuer le paiement pour débloquer votre QR code et
                télécharger votre billet PDF.
                <div style={{ marginTop: 10 }}>
                  <button
                    type="button"
                    className="button-primary"
                    style={{ width: '100%' }}
                    onClick={onGoToBooking}
                  >
                    Prendre et payer mon Pass
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        <button className="back-secondary" onClick={onBack}>
          Retour à l&apos;événement
        </button>
      </div>
    </main>
  )
}

export default function TicketingApp() {
  const [view, setView] = useState<View>('event')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [quantities, setQuantities] = useState<Record<PassType, number>>({
    standard: 0,
    vip: 1,
  })
  const [currentTicket, setCurrentTicket] = useState<TicketRecord | null>(null)
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const [showLookupModal, setShowLookupModal] = useState(false)
  const [formError, setFormError] = useState('')

  const totalAmount = useMemo(
    () =>
      quantities.standard * prices.standard + quantities.vip * prices.vip,
    [quantities]
  )

  const navigate = (next: View) => {
    setView(next)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const reserve = () =>
    document
      .getElementById('passes')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  const handleGoToBooking = () => {
    setView('event')
    setTimeout(() => {
      document
        .getElementById('passes')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 50)
  }

  const handleStartPayment = () => {
    if (totalAmount <= 0) {
      setFormError('Veuillez sélectionner au moins un pass.')
      return
    }
    if (name.trim().length < 2) {
      setFormError('Veuillez renseigner votre nom complet.')
      return
    }
    if (phone.replace(/\D/g, '').length < 8) {
      setFormError('Veuillez renseigner un numéro de téléphone valide.')
      return
    }
    setFormError('')
    setShowPaymentModal(true)
  }

  return (
    <div className="app-shell">
      <Header onFindTicket={() => setShowLookupModal(true)} />
      <Tabs view={view} onChange={navigate} />

      {view === 'event' && (
        <EventPage
          onReserve={reserve}
          name={name}
          setName={setName}
          phone={phone}
          setPhone={setPhone}
          quantities={quantities}
          setQuantities={setQuantities}
          onStartPayment={handleStartPayment}
          formError={formError}
        />
      )}

      {view === 'ticket' && (
        <TicketPreview
          onBack={() => navigate('event')}
          onGoToBooking={handleGoToBooking}
          ticket={currentTicket}
          onTicketUpdated={setCurrentTicket}
          fallbackName={name}
          fallbackQuantities={quantities}
        />
      )}

      {showPaymentModal && (
        <PaymentModal
          total={totalAmount}
          name={name}
          phone={phone}
          quantities={quantities}
          onClose={() => setShowPaymentModal(false)}
          onSuccess={(ticket) => {
            setCurrentTicket(ticket)
            setShowPaymentModal(false)
            navigate('ticket')
          }}
        />
      )}

      {showLookupModal && (
        <LookupModal
          onClose={() => setShowLookupModal(false)}
          onSelectTicket={(t) => {
            setCurrentTicket(t)
            navigate('ticket')
          }}
        />
      )}
    </div>
  )
}
