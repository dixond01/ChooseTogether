// The public FAQ page at /#/f/:slug/faq (no sign-in). Managers write it in
// Settings → FAQ Page; get_public_faq() returns nothing while it's turned off.
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { supabase } from '../lib/supabase'
import { LOGO_URL } from '../lib/format'
import { parseFaq, type FaqItem } from '../lib/projectForm'

export default function PublicFaq() {
  const { slug = '' } = useParams()
  // undefined = loading, null = no FAQ for this link
  const [page, setPage] = useState<{ name: string; items: FaqItem[] } | null | undefined>(undefined)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    supabase.rpc('get_public_faq', { p_slug: slug }).then(({ data, error }) => {
      if (error) return setLoadError(error.message)
      const row = data?.[0]
      setPage(row ? { name: row.name, items: parseFaq(row.faq) } : null)
    })
  }, [slug])

  return (
    <div className="public">
      <header className="public-head">
        <img src={LOGO_URL} alt="" />
        <span>ChooseTogether</span>
      </header>
      <main className="public-main">
        {loadError ? (
          <p className="error">{loadError}</p>
        ) : page === undefined ? (
          <p className="muted">Loading…</p>
        ) : page === null ? (
          <h1 className="page-title">This page doesn't exist.</h1>
        ) : (
          <>
            <Link to={`/f/${slug}`} className="back">← {page.name}</Link>
            <h1 className="page-title">FAQ</h1>
            <div className="faq">
              {page.items.map((x, i) => (
                <details key={i}>
                  <summary>{x.question}</summary>
                  <p>{x.answer}</p>
                </details>
              ))}
            </div>
          </>
        )}
      </main>
    </div>
  )
}
