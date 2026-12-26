'use client'

import React from "react";

export default function Footer() {
  return (
    <footer className="w-full border-t border-white/10 bg-black text-zinc-400 py-6 px-6">
      <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs sm:text-sm">
        <div className="font-semibold text-white tracking-tight">
          Incognito
        </div>
        <p className="text-zinc-500 text-center">
          Anonymous video chat. Be respectful and follow community guidelines.
        </p>
        <div className="text-zinc-500">
          © {new Date().getFullYear()} Incognito
        </div>
      </div>
    </footer>
  );
}