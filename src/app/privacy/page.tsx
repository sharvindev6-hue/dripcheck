import Link from 'next/link'

export const metadata = {
  title: 'Privacy and data',
  robots: { index: false, follow: false },
}

/**
 * Public, accurate description of what the app stores and who processes it.
 * This is deliberately concrete: every claim matches the code (private bucket,
 * metadata-stripped uploads, no analytics, no third-party scripts).
 */
export default function PrivacyPage() {
  return (
    <main className="login">
      <div className="login-inner">
        <h1 className="login-title">
          Privacy
          <br />
          <em>and your data</em>
        </h1>
        <p className="login-sub">
          What DripCheck keeps, where it goes, and how to remove it.
        </p>

        <div className="login-card">
          <h2>What is stored</h2>
          <p>
            Your email address, the wardrobe photos you upload, the item details you save, the
            outfits you generate, and the optional sizing, silhouette and city you enter.
          </p>

          <h2>Where it lives</h2>
          <p>
            Data is stored in Supabase (Postgres and a private storage bucket). Photos are readable
            only by your signed-in account through short-lived signed URLs. Uploads are decoded and
            re-encoded server-side, which removes EXIF metadata including GPS coordinates before
            anything is stored.
          </p>

          <h2>Who processes it</h2>
          <p>
            Supabase provides authentication, database and storage. When the corresponding keys are
            configured, an image-tagging or stylist model provider (NVIDIA NIM or Google Gemini) and
            OpenWeather receive only the data needed for that request. There are no analytics,
            advertising or tracking scripts, and no third-party JavaScript runs in the app.
          </p>

          <h2>How long</h2>
          <p>
            Until you delete it. Security logs are structured, contain no photos or email addresses,
            and pseudonymise account identifiers with a server-side salt.
          </p>

          <h2>Your controls</h2>
          <p>
            The You screen can export everything as JSON, sign you out of every device, and delete
            your account. Deletion removes your photos and your rows; the account itself is removed
            through the authentication provider.
          </p>

          <h2>Contact</h2>
          <p>
            Security reports and privacy requests: use the contact in{' '}
            <a href="/.well-known/security.txt">security.txt</a>.
          </p>

          <p className="login-fine">
            <Link href="/login">Back to sign in</Link>
          </p>
        </div>
      </div>
    </main>
  )
}
