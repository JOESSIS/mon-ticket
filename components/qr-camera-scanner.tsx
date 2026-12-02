'use client'

import { useEffect, useRef, useState } from 'react'
import { Camera, CameraOff, SwitchCamera } from 'lucide-react'
import jsQR from 'jsqr'

interface BarcodeDetectorLike {
  detect: (
    source: CanvasImageSource
  ) => Promise<Array<{ rawValue?: string }>>
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: {
      formats?: string[]
    }) => BarcodeDetectorLike
  }
}

export default function QrCameraScanner({
  onDetected,
  onClose,
}: {
  onDetected: (rawCode: string) => Promise<void>
  onClose: () => void
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const busyRef = useRef(false)
  const lastScannedRef = useRef<{ code: string; at: number }>({
    code: '',
    at: 0,
  })
  const onDetectedRef = useRef(onDetected)
  onDetectedRef.current = onDetected

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>(
    'environment'
  )
  const [status, setStatus] = useState<'starting' | 'active' | 'error'>(
    'starting'
  )
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    let cancelled = false
    let intervalId: ReturnType<typeof setInterval> | null = null

    const stopStream = () => {
      if (intervalId) {
        clearInterval(intervalId)
        intervalId = null
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop())
        streamRef.current = null
      }
    }

    const startCamera = async () => {
      setStatus('starting')
      setErrorMsg('')

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setStatus('error')
        setErrorMsg(
          'Votre navigateur ne permet pas l’accès à la caméra (assurez-vous d’ouvrir la page en HTTPS dans Safari ou Chrome).'
        )
        return
      }

      try {
        let stream: MediaStream
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
          })
        } catch {
          // Secours sur les appareils sans caméra arrière (ex. webcam PC)
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: true,
          })
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }

        streamRef.current = stream
        const video = videoRef.current
        if (!video) return

        video.srcObject = stream
        video.setAttribute('playsinline', 'true')
        video.muted = true
        await video.play()
        setStatus('active')

        // Utiliser BarcodeDetector natif si disponible (Android Chrome), sinon jsQR (iPhone Safari / Firefox / Desktop)
        let detector: BarcodeDetectorLike | null = null
        if (typeof window !== 'undefined' && window.BarcodeDetector) {
          try {
            detector = new window.BarcodeDetector({ formats: ['qr_code'] })
          } catch {
            detector = null
          }
        }

        const handleCodeFound = async (rawValue: string) => {
          const trimmed = rawValue.trim()
          if (!trimmed || busyRef.current) return
          const now = Date.now()
          if (
            lastScannedRef.current.code === trimmed &&
            now - lastScannedRef.current.at < 3500
          ) {
            return
          }
          lastScannedRef.current = { code: trimmed, at: now }
          busyRef.current = true
          try {
            if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
              navigator.vibrate(100)
            }
            await onDetectedRef.current(trimmed)
          } finally {
            setTimeout(() => {
              busyRef.current = false
            }, 900)
          }
        }

        intervalId = setInterval(async () => {
          if (cancelled || busyRef.current) return
          const v = videoRef.current
          const canvas = canvasRef.current
          if (!v || !canvas || v.readyState < 2 || v.videoWidth === 0) return

          // 1. Tentative rapide via BarcodeDetector natif
          if (detector) {
            try {
              const codes = await detector.detect(v)
              const first = codes.find((c) => c.rawValue)?.rawValue
              if (first) {
                await handleCodeFound(first)
                return
              }
            } catch {
              // Bascule silencieuse sur jsQR ci-dessous
            }
          }

          // 2. Décodage universel jsQR (fonctionne sur iPhone Safari, Android, Desktop)
          const targetW = Math.min(v.videoWidth, 640)
          const scale = targetW / v.videoWidth
          const targetH = Math.round(v.videoHeight * scale)
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW
            canvas.height = targetH
          }
          const ctx = canvas.getContext('2d', { willReadFrequently: true })
          if (!ctx) return
          ctx.drawImage(v, 0, 0, targetW, targetH)
          const imageData = ctx.getImageData(0, 0, targetW, targetH)
          const qr = jsQR(imageData.data, targetW, targetH, {
            inversionAttempts: 'attemptBoth',
          })
          if (qr?.data) {
            await handleCodeFound(qr.data)
          }
        }, 220)
      } catch (err) {
        if (cancelled) return
        setStatus('error')
        const name = err instanceof Error ? err.name : ''
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setErrorMsg(
            'Accès à la caméra refusé. Autorisez l’appareil photo dans les réglages de votre navigateur pour ce site, puis réessayez.'
          )
        } else if (name === 'NotFoundError') {
          setErrorMsg('Aucune caméra détectée sur cet appareil.')
        } else {
          setErrorMsg(
            'Impossible de démarrer la caméra. Vérifiez qu’aucune autre application ne l’utilise.'
          )
        }
      }
    }

    startCamera()
    return () => {
      cancelled = true
      stopStream()
    }
  }, [facingMode])

  return (
    <div className="qr-scanner-panel">
      <div className="qr-scanner-topbar">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Camera size={14} /> Caméra QR active — placez le QR code dans le cadre
        </span>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="btn-xs"
            onClick={() =>
              setFacingMode((prev) =>
                prev === 'environment' ? 'user' : 'environment'
              )
            }
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            <SwitchCamera size={12} /> Inverser
          </button>
          <button
            type="button"
            className="btn-xs"
            onClick={onClose}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              borderColor: '#5c1f28',
              background: '#231115',
              color: '#f58999',
            }}
          >
            <CameraOff size={12} /> Fermer
          </button>
        </div>
      </div>

      {status === 'error' ? (
        <div className="form-error" style={{ marginTop: 10 }}>
          {errorMsg}
        </div>
      ) : (
        <div className="qr-video-box">
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className="qr-video"
          />
          <div className="qr-reticle" aria-hidden="true">
            <span className="qr-corner tl" />
            <span className="qr-corner tr" />
            <span className="qr-corner bl" />
            <span className="qr-corner br" />
          </div>
          {status === 'starting' && (
            <div className="qr-loading-overlay">
              Ouverture de l&apos;appareil photo...
            </div>
          )}
        </div>
      )}

      <canvas ref={canvasRef} style={{ display: 'none' }} />
    </div>
  )
}
