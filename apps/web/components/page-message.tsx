import type { ReactNode } from 'react'

export const primaryAction = 'inline-flex items-center rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-primary-700'
export const secondaryAction = 'inline-flex items-center rounded-full border border-gray-200 px-5 py-2.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-100'

/** Same card as the offline screen: what happened, then what to do next. */
export function PageMessage({ title, description, alert, children }: {
  title: string
  description: string
  alert?: boolean
  children: ReactNode
}) {
  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-md items-center px-6 py-12">
      <div role={alert ? 'alert' : undefined} className="w-full break-keep rounded-3xl border border-gray-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold text-gray-900">{title}</h1>
        <p className="mt-3 text-sm leading-6 text-gray-600">{description}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">{children}</div>
      </div>
    </div>
  )
}
