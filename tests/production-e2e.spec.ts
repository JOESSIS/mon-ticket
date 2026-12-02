import { expect, test } from '@playwright/test'

const ADMIN_CODE = process.env.ADMIN_ACCESS_CODE || 'MonCode2026!'

test.describe('Soirée Highlight 2026 — Production E2E & Sécurité', () => {
  test('1. Page publique : affiche, logo, dress code, pass 5 000 F et zéro trace admin', async ({
    page,
  }) => {
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })

    const response = await page.goto('/', { waitUntil: 'networkidle' })
    expect(response?.status()).toBe(200)

    // Vérification des en-têtes de sécurité HTTP
    const headers = response?.headers() || {}
    expect(headers['x-content-type-options']).toBe('nosniff')
    expect(headers['x-frame-options']).toBe('DENY')
    expect(headers['strict-transport-security']).toContain('max-age=')

    // Contenu officiel mis à jour
    await expect(
      page.getByRole('heading', { name: /SOIRÉE\s*HIGHLIGHT\s*2026/i })
    ).toBeVisible()
    await expect(
      page.getByText("ÉLÉGANCE À L'AFRICAINE", { exact: false })
    ).toBeVisible()
    await expect(
      page
        .getByText('Sortez vos plus belles tenues africaines', { exact: false })
        .first()
    ).toBeVisible()
    await expect(
      page.getByText(
        'Ce pass est dédié à toute personne ayant un invité hors de BLOOM.'
      )
    ).toBeVisible()

    // Nouvelle affiche & nouveau logo MonTicket chargés sans erreur (naturalWidth > 0)
    const posterImg = page
      .locator('img[src="/events/highlight-2026-poster.jpg"]')
      .first()
    await expect(posterImg).toBeVisible()
    const posterWidth = await posterImg.evaluate(
      (el: HTMLImageElement) => el.naturalWidth
    )
    expect(posterWidth).toBeGreaterThan(100)

    const logoImg = page.locator('img[src="/logo-monticket.jpg"]').first()
    await expect(logoImg).toBeVisible()
    const logoWidth = await logoImg.evaluate(
      (el: HTMLImageElement) => el.naturalWidth
    )
    expect(logoWidth).toBeGreaterThan(50)

    // Aucune trace de l'espace admin sur le site public
    const bodyText = await page.locator('body').innerText()
    expect(bodyText.toLowerCase()).not.toContain('espace admin')
    expect(bodyText.toLowerCase()).not.toContain('portail-staff')
    expect(bodyText.toLowerCase()).not.toContain('scanner')

    // Aucun débordement horizontal (responsive mobile & desktop)
    const hasOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 2
    )
    expect(hasOverflow).toBe(false)
    expect(consoleErrors).toEqual([])
  })

  test('2. Billet PDF strictement verrouillé avant paiement (pas de téléchargement ni QR)', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: '2. Billet PDF' }).click()

    await expect(page.getByText('QR CODE VERROUILLÉ')).toBeVisible()
    await expect(
      page.getByText('Téléchargement verrouillé — Paiement non confirmé')
    ).toBeVisible()
    await expect(page.getByText('Aucun pass sélectionné')).toBeVisible()
    await expect(
      page.getByRole('button', { name: /Télécharger mon billet/i })
    ).toHaveCount(0)
  })

  test('3. Choix libre du pass (aucun billet présélectionné) & flux paiement direct 1 clic', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'networkidle' })

    // À l'ouverture : les deux pass démarrent à 0 et le bouton paiement est désactivé
    const outputs = page.locator('.quantity-control output')
    await expect(outputs).toHaveCount(2)
    await expect(outputs.nth(0)).toHaveText('0')
    await expect(outputs.nth(1)).toHaveText('0')

    const totalEl = page.locator('.total-line strong')
    await expect(totalEl).toHaveText('0 F CFA')

    const payBtn = page.getByRole('button', { name: 'Payer via Mobile Money' })
    await expect(payBtn).toBeDisabled()
    await expect(
      page.getByText('Choisissez au moins un pass ci-dessus pour continuer.')
    ).toBeVisible()

    // Sélectionner 1 Pass Single (3 000 F CFA) -> total mis à jour et bouton activé
    await page.getByRole('button', { name: 'Ajouter un pass standard' }).click()
    await expect(outputs.nth(0)).toHaveText('1')
    await expect(totalEl).toContainText('3')
    await expect(payBtn).toBeEnabled()

    // Ajouter aussi 1 Pass Pour Deux (5 000 F CFA) -> total = 8 000 F CFA
    await page.getByRole('button', { name: 'Ajouter un pass vip' }).click()
    await expect(outputs.nth(1)).toHaveText('1')
    await expect(totalEl).toContainText('8')

    // Validation formulaire avant appel SasPay (ne déclenche pas de paiement réel si nom vide)
    await payBtn.click()
    await expect(
      page.getByText('Veuillez renseigner votre nom complet.')
    ).toBeVisible()
  })

  test('4. Sécurité routes : /admin redirige vers /, robots.txt et /api/health Supabase', async ({
    request,
  }) => {
    const healthRes = await request.get('/api/health')
    expect(healthRes.status()).toBe(200)
    const healthJson = await healthRes.json()
    expect(healthJson.ok).toBe(true)
    expect(healthJson.database).toBe('supabase_active')

    const robotsRes = await request.get('/robots.txt')
    expect(robotsRes.status()).toBe(200)
    const robotsTxt = await robotsRes.text()
    expect(robotsTxt).toContain('Disallow: /portail-staff-26')
    expect(robotsTxt).toContain('Disallow: /admin')

    const adminRes = await request.get('/admin', { maxRedirects: 0 })
    expect([301, 302, 307, 308]).toContain(adminRes.status())
    expect(adminRes.headers()['location']).toBe('/')

    // API staff strictement protégée (401 sans cookie HttpOnly)
    const unauthStaff = await request.get('/api/staff/tickets')
    expect(unauthStaff.status()).toBe(401)
  })

  test('5. Portail Staff /portail-staff-26 : noindex, code serveur, persistance session et verrouillage', async ({
    page,
  }) => {
    const res = await page.goto('/portail-staff-26', {
      waitUntil: 'domcontentloaded',
    })
    expect(res?.status()).toBe(200)
    expect(res?.headers()['x-robots-tag']).toContain('noindex')
    expect(res?.headers()['permissions-policy']).toContain('camera=(self)')

    const robotsMeta = await page
      .locator('meta[name="robots"]')
      .getAttribute('content')
    expect(robotsMeta?.toLowerCase()).toContain('noindex')

    // Écran verrouillé uniquement : champ code + Valider
    const codeInput = page.getByLabel("Code d'accès")
    await expect(codeInput).toBeVisible()
    await expect(page.getByText('Tableau de bord')).toHaveCount(0)

    // Mauvais code rejeté
    await codeInput.fill('MauvaisCode999')
    await page.getByRole('button', { name: 'Valider' }).click()
    await expect(page.getByText('Code d’accès incorrect.')).toBeVisible()

    // Bon code déverrouille le tableau de bord Supabase + Scanner caméra
    await codeInput.fill(ADMIN_CODE)
    await page.getByRole('button', { name: 'Valider' }).click()
    await expect(
      page.getByText("Tableau de bord & Contrôle d'accès")
    ).toBeVisible()
    await expect(page.getByText('Supabase Sécurisé')).toBeVisible()
    await expect(
      page.getByRole('button', { name: /Scanner avec la caméra/i })
    ).toBeVisible()

    // Persistance de session après rechargement de page (cookie HttpOnly)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(
      page.getByText("Tableau de bord & Contrôle d'accès")
    ).toBeVisible()

    // Verrouiller / Quitter referme immédiatement l'accès
    await page.getByRole('button', { name: /Verrouiller \/ Quitter/i }).click()
    await expect(page.getByLabel("Code d'accès")).toBeVisible()
  })
})
