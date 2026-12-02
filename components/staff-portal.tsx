'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDownToLine,
  ArrowLeft,
  CalendarDays,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock3,
  Lock,
  LogOut,
  MapPin,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Shirt,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import QrCameraScanner from '@/components/qr-camera-scanner'
import type { PassType, TicketRecord } from '@/lib/tickets'

const prices: Record<PassType, number> = { standard: 3000, vip: 5000 }
const formatPrice = (amount: number) =>
  `${new Intl.NumberFormat('fr-FR').format(amount)} F CFA`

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
    return <span className="status-badge is-cancelled">Annulé</span>
  }
  return (
    <span className="status-badge is-pending">
      Vérification paiement en cours
    </span>
  )
}

function StaffTicketPreview({
  ticket,
  onBack,
}: {
  ticket: TicketRecord
  onBack: () => void
}) {
  return (
    <main className="ticket-preview">
      <button className="back-link" onClick={onBack}>
        <ArrowLeft size={15} /> Retour au tableau de bord
      </button>
      <div className="ticket-heading">
        <p className="eyebrow">BILLET PARTICIPANT</p>
        <h1>Billet de la soirée</h1>
        <div style={{ marginTop: 10 }}>
          <StatusBadge status={ticket.status} checkedIn={ticket.checkedIn} />
        </div>
      </div>

      <article className="physical-ticket">
        <div className="ticket-topline">
          <span className="ticket-organizer">BLOOM CITY ANAGKAZO</span>
          <span className="brand">
            <img
              src="/logo-monticket.jpg"
              alt="MonTicket"
              className="brand-logo"
            />
            <span>MonTicket</span>
          </span>
        </div>
        <img
          className="ticket-photo"
          src="/events/highlight-2026-poster.jpg"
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
            <div className="qr-box">
              <QRCodeSVG
                value={`mon-ticket:${ticket.reference}`}
                size={128}
                level="H"
                includeMargin
                aria-label={`QR code du billet ${ticket.reference}`}
              />
            </div>
            <span>RÉFÉRENCE DU BILLET</span>
            <strong>#{ticket.reference}</strong>
          </div>
        </div>
        <div className="ticket-perforation" />
        <div className="ticket-bottom">
          <div>
            <small>PARTICIPANT</small>
            <strong>{ticket.name}</strong>
            <small style={{ color: '#a1a1aa' }}>+225 {ticket.phone}</small>
          </div>
          <div>
            <small>CATÉGORIE DU PASS</small>
            <strong className="ticket-pass">
              {formatPassSummary(ticket.quantities)}
            </strong>
            <small style={{ color: '#a1a1aa' }}>
              Total : {formatPrice(ticket.totalAmount)} (
              {ticket.paymentProvider.toUpperCase()} · Réf.{' '}
              {ticket.transactionRef})
            </small>
          </div>
        </div>
        <div className="ticket-ribbon">
          SOIRÉE HIGHLIGHT · 22 DÉCEMBRE 2026
        </div>
      </article>

      <div className="ticket-actions">
        <button
          className="button-primary download-button"
          onClick={() => window.print()}
        >
          <ArrowDownToLine size={17} /> Télécharger / Imprimer le billet (PDF)
        </button>
        <button className="back-secondary" onClick={onBack}>
          Retour au tableau de bord
        </button>
      </div>
    </main>
  )
}

export default function StaffPortal({
  initialAuthenticated,
}: {
  initialAuthenticated: boolean
}) {
  const [unlocked, setUnlocked] = useState(initialAuthenticated)
  const [codeInput, setCodeInput] = useState('')
  const [authError, setAuthError] = useState('')
  const [isVerifying, setIsVerifying] = useState(false)
  const [isLocking, setIsLocking] = useState(false)

  const [tickets, setTickets] = useState<TicketRecord[]>([])
  const [loadingTickets, setLoadingTickets] = useState(false)
  const [selectedTicket, setSelectedTicket] = useState<TicketRecord | null>(
    null
  )
  const [filterText, setFilterText] = useState('')
  const [scanInput, setScanInput] = useState('')
  const [cameraOpen, setCameraOpen] = useState(false)
  const [scanResult, setScanResult] = useState<{
    type: 'ok' | 'warn' | 'err'
    message: string
  } | null>(null)

  const fetchTickets = useCallback(async () => {
    setLoadingTickets(true)
    try {
      const res = await fetch('/api/staff/tickets', { cache: 'no-store' })
      if (res.status === 401) {
        setUnlocked(false)
        setTickets([])
        return
      }
      if (res.ok) {
        const json = await res.json()
        setTickets(Array.isArray(json.tickets) ? json.tickets : [])
      }
    } catch (err) {
      console.error('Erreur chargement billets:', err)
    } finally {
      setLoadingTickets(false)
    }
  }, [])

  useEffect(() => {
    if (!unlocked) return
    fetchTickets()
    const timer = setInterval(fetchTickets, 10000)
    return () => clearInterval(timer)
  }, [unlocked, fetchTickets])

  const stats = useMemo(() => {
    const confirmed = tickets.filter((t) => t.status === 'confirmed')
    const revenue = confirmed.reduce((acc, t) => acc + t.totalAmount, 0)
    const pending = tickets.filter((t) => t.status === 'pending_payment').length
    const checkedIn = tickets.filter((t) => t.checkedIn).length
    return {
      total: tickets.length,
      confirmed: confirmed.length,
      pending,
      revenue,
      checkedIn,
    }
  }, [tickets])

  const filteredTickets = useMemo(() => {
    const q = filterText.trim().toLowerCase()
    if (!q) return tickets
    return tickets.filter(
      (t) =>
        t.reference.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.phone.toLowerCase().includes(q) ||
        t.transactionRef.toLowerCase().includes(q)
    )
  }, [tickets, filterText])

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!codeInput.trim()) {
      setAuthError('Veuillez saisir le code d’accès.')
      return
    }
    setIsVerifying(true)
    setAuthError('')
    try {
      const res = await fetch('/api/staff-auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: codeInput }),
      })
      const json = await res.json()
      if (res.ok && json.authenticated) {
        setUnlocked(true)
        setCodeInput('')
      } else {
        setAuthError(json.error || 'Code d’accès incorrect.')
      }
    } catch {
      setAuthError('Erreur de connexion au serveur.')
    } finally {
      setIsVerifying(false)
    }
  }

  const handleLock = async () => {
    setIsLocking(true)
    try {
      await fetch('/api/staff-auth', { method: 'DELETE' })
    } finally {
      setSelectedTicket(null)
      setTickets([])
      setScanResult(null)
      setUnlocked(false)
      setIsLocking(false)
    }
  }

  const updateTicketViaApi = async (
    reference: string,
    action: 'confirm' | 'checkin'
  ) => {
    const res = await fetch('/api/staff/tickets', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference, action }),
    })
    const json = await res.json()
    if (res.status === 401) {
      setUnlocked(false)
      return { ok: false, status: 401, error: 'Session expirée.' }
    }
    if (res.ok && json.ticket) {
      setTickets((prev) =>
        prev.map((t) =>
          t.reference === json.ticket.reference ? json.ticket : t
        )
      )
      return { ok: true, status: res.status, ticket: json.ticket as TicketRecord }
    }
    return {
      ok: false,
      status: res.status,
      error: json.error || 'Action impossible.',
      alreadyCheckedIn: Boolean(json.alreadyCheckedIn),
    }
  }

  const playBeep = (kind: 'ok' | 'err') => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext
      if (!AudioCtx) return
      const ctx = new AudioCtx()
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = kind === 'ok' ? 'sine' : 'sawtooth'
      osc.frequency.value = kind === 'ok' ? 880 : 240
      gain.gain.value = 0.08
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start()
      osc.stop(ctx.currentTime + (kind === 'ok' ? 0.14 : 0.28))
    } catch {
      // Audio non critique
    }
  }

  const processScanCode = async (raw: string) => {
    const cleaned = raw.trim()
    if (!cleaned) return
    const result = await updateTicketViaApi(cleaned, 'checkin')
    if (result.ok && result.ticket) {
      playBeep('ok')
      setScanResult({
        type: 'ok',
        message: `VALIDE — Entrée autorisée pour ${result.ticket.name} (#${result.ticket.reference}) — ${formatPassSummary(result.ticket.quantities)}.`,
      })
      setScanInput('')
    } else if (result.alreadyCheckedIn) {
      playBeep('err')
      setScanResult({
        type: 'warn',
        message: result.error || 'Ce billet a DÉJÀ été scanné !',
      })
    } else {
      playBeep('err')
      setScanResult({
        type: 'err',
        message: result.error || 'Billet introuvable ou non payé.',
      })
    }
  }

  const handleQuickScan = async (e: React.FormEvent) => {
    e.preventDefault()
    await processScanCode(scanInput)
  }

  if (!unlocked) {
    return (
      <div className="app-shell" style={{ display: 'grid', placeItems: 'center', padding: 20 }}>
        <div className="buyer-card" style={{ width: 'min(100%, 380px)' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              marginBottom: 14,
              color: '#a1a1aa',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Lock size={15} />
              <span className="eyebrow">ACCÈS RESTREINT</span>
            </div>
            <img
              src="/logo-monticket.jpg"
              alt="MonTicket"
              className="brand-logo"
              style={{ width: 28, height: 28 }}
            />
          </div>
          <form onSubmit={handleUnlock}>
            <label className="field-label" htmlFor="staff-access-code">
              Code d&apos;accès
            </label>
            <input
              id="staff-access-code"
              type="password"
              className="buyer-input"
              placeholder="Saisissez le code d’accès"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              autoComplete="current-password"
              autoFocus
            />
            {authError && <p className="form-error">{authError}</p>}
            <button
              type="submit"
              className="payment-button"
              disabled={isVerifying}
              style={{ marginTop: 12 }}
            >
              {isVerifying ? 'Vérification...' : 'Valider'}
            </button>
          </form>
        </div>
      </div>
    )
  }

  if (selectedTicket) {
    return (
      <div className="app-shell">
        <StaffTicketPreview
          ticket={selectedTicket}
          onBack={() => setSelectedTicket(null)}
        />
      </div>
    )
  }

  return (
    <div className="app-shell">
      <main className="admin-page">
        <div className="booking-heading" style={{ marginBottom: 16 }}>
          <div>
            <p className="eyebrow">BLOOM CITY ANAGKAZO · PORTAIL STAFF</p>
            <h2>Tableau de bord &amp; Contrôle d&apos;accès</h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="status-badge is-confirmed">
              <ShieldCheck size={11} /> Supabase Sécurisé
            </span>
            <button
              type="button"
              className="btn-xs"
              onClick={fetchTickets}
              disabled={loadingTickets}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '7px 10px',
              }}
            >
              <RefreshCw size={11} /> {loadingTickets ? '...' : 'Actualiser'}
            </button>
            <button
              type="button"
              className="btn-xs"
              onClick={handleLock}
              disabled={isLocking}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '7px 11px',
                borderColor: '#5c1f28',
                background: '#231115',
                color: '#f58999',
              }}
            >
              <LogOut size={12} /> Verrouiller / Quitter
            </button>
          </div>
        </div>

        <div className="admin-stats">
          <div className="stat-card">
            <small>TOTAL RÉSERVATIONS</small>
            <strong>{stats.total}</strong>
          </div>
          <div className="stat-card">
            <small>EN ATTENTE DE VALIDATION</small>
            <strong style={{ color: '#f6c467' }}>{stats.pending}</strong>
          </div>
          <div className="stat-card">
            <small>BILLETS CONFIRMÉS</small>
            <strong style={{ color: '#5ce096' }}>{stats.confirmed}</strong>
          </div>
          <div className="stat-card">
            <small>ENTRÉES SCANNÉES (CHECK-IN)</small>
            <strong style={{ color: '#7cb3ff' }}>{stats.checkedIn}</strong>
          </div>
          <div className="stat-card">
            <small>RECETTES CONFIRMÉES</small>
            <strong>{formatPrice(stats.revenue)}</strong>
          </div>
        </div>

        <div className="buyer-card" style={{ marginBottom: 20 }}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              marginBottom: 12,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 11,
                fontWeight: 650,
              }}
            >
              <QrCode size={16} /> Contrôle d&apos;entrée — Scanner QR ou
              référence
            </div>
            <button
              type="button"
              className="button-primary"
              style={{ minHeight: 36, padding: '0 14px', gap: 7 }}
              onClick={() => setCameraOpen((prev) => !prev)}
            >
              {cameraOpen ? (
                <>
                  <CameraOff size={15} /> Fermer la caméra
                </>
              ) : (
                <>
                  <Camera size={15} /> Scanner avec la caméra
                </>
              )}
            </button>
          </div>

          <form
            onSubmit={handleQuickScan}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              alignItems: 'center',
            }}
          >
            <input
              className="buyer-input"
              style={{ flex: '1 1 220px' }}
              placeholder="Ou saisissez manuellement ex. SH26-0842"
              value={scanInput}
              onChange={(e) => setScanInput(e.target.value)}
            />
            <button
              type="submit"
              className="btn-xs is-checkin"
              style={{ minHeight: 34, padding: '0 14px', fontSize: 9.5 }}
            >
              Vérifier &amp; Valider l&apos;entrée
            </button>
          </form>

          {cameraOpen && (
            <QrCameraScanner
              onDetected={processScanCode}
              onClose={() => setCameraOpen(false)}
            />
          )}

          {scanResult && (
            <p
              style={{
                marginTop: 12,
                marginBottom: 0,
                padding: '10px 12px',
                borderRadius: 5,
                fontSize: 10,
                fontWeight: 600,
                background:
                  scanResult.type === 'ok'
                    ? '#0f2e1d'
                    : scanResult.type === 'warn'
                      ? '#2d200b'
                      : '#2b1115',
                color:
                  scanResult.type === 'ok'
                    ? '#5ce096'
                    : scanResult.type === 'warn'
                      ? '#f6c467'
                      : '#f27487',
              }}
            >
              {scanResult.message}
            </p>
          )}
        </div>

        <div className="admin-bar">
          <input
            className="buyer-input"
            style={{ maxWidth: 340 }}
            placeholder="Filtrer par nom, téléphone, #SH26 ou réf. Mobile Money..."
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
        </div>

        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Référence</th>
                <th>Participant</th>
                <th>Pass &amp; Montant</th>
                <th>Paiement Mobile Money</th>
                <th>Statut</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredTickets.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    style={{
                      textAlign: 'center',
                      padding: 24,
                      color: '#777780',
                    }}
                  >
                    Aucune réservation enregistrée pour le moment.
                  </td>
                </tr>
              ) : (
                filteredTickets.map((t) => (
                  <tr key={t.reference}>
                    <td>
                      <strong>#{t.reference}</strong>
                      <div style={{ color: '#777780', fontSize: 7.5 }}>
                        {new Date(t.createdAt).toLocaleString('fr-FR')}
                      </div>
                    </td>
                    <td>
                      <strong>{t.name}</strong>
                      <div style={{ color: '#a1a1aa' }}>+225 {t.phone}</div>
                    </td>
                    <td>
                      <strong>{formatPrice(t.totalAmount)}</strong>
                      <div style={{ color: '#a1a1aa', fontSize: 8 }}>
                        {formatPassSummary(t.quantities)}
                      </div>
                    </td>
                    <td>
                      <strong style={{ textTransform: 'uppercase' }}>
                        {t.paymentProvider}
                      </strong>
                      <div style={{ color: '#a1a1aa' }}>
                        Réf: {t.transactionRef}
                      </div>
                    </td>
                    <td>
                      <StatusBadge status={t.status} checkedIn={t.checkedIn} />
                    </td>
                    <td>
                      <div className="admin-actions">
                        {t.status !== 'confirmed' && (
                          <button
                            type="button"
                            className="btn-xs is-approve"
                            onClick={() =>
                              updateTicketViaApi(t.reference, 'confirm')
                            }
                          >
                            Confirmer Paiement
                          </button>
                        )}
                        {!t.checkedIn && (
                          <button
                            type="button"
                            className="btn-xs is-checkin"
                            onClick={() =>
                              updateTicketViaApi(t.reference, 'checkin')
                            }
                          >
                            Valider Entrée
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-xs"
                          onClick={() => setSelectedTicket(t)}
                        >
                          Voir Billet PDF
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  )
}
