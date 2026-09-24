import { Inter, Onest as Body } from 'next/font/google'
import '@fontsource/poppins'

export default function Page() {
  return (
    <main>
      <h1 className="bg-gradient-to-r from-indigo-500 to-purple-600 bg-clip-text text-transparent">Hello</h1>
      <div className="rounded-xl backdrop-blur-lg bg-white/30">Glass</div>
      <button className="bg-indigo-600 text-white">Go</button>
    </main>
  )
}
