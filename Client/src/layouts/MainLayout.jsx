import React from 'react';
import { Outlet, Link } from 'react-router-dom';

const MainLayout = () => {
    return (
        <div className="min-h-screen flex flex-col">
            {/* Clean Paper-Ruled Header with Quick Navigation */}
            <header className="sticky top-0 z-40 bg-paper/95 border-b border-paper-border">
                <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
                    <Link to="/" className="flex items-center gap-2.5 group" aria-label="YTStitch Home">
                        <img
                            src="/logo.png"
                            alt="YTStitch logo"
                            width={36}
                            height={36}
                            className="w-9 h-9 rounded-xl shadow-[0_2px_0_#0369a1] group-hover:translate-y-[-1px] transition-transform duration-150"
                        />
                        <span className="text-lg font-extrabold tracking-tight text-ink">
                            YT<span className="text-cloud">Stitch</span>
                        </span>
                    </Link>

                    <nav aria-label="Primary Navigation" className="flex items-center gap-5 sm:gap-7 text-xs sm:text-sm font-medium text-ink-muted">
                        <a href="#how-it-works" className="hover:text-ink transition-colors">
                            How It Works
                        </a>
                        <a href="#supported-qualities" className="hover:text-ink transition-colors">
                            Formats
                        </a>
                        <a href="#faq" className="hover:text-ink transition-colors">
                            FAQ
                        </a>
                    </nav>
                </div>
            </header>

            <main className="flex-1 max-w-4xl mx-auto w-full px-4 sm:px-6 py-10 sm:py-12">
                <Outlet />
            </main>

            <footer className="border-t border-paper-border bg-paper-alt/80 mt-auto">
                <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-ink-muted">
                    <span>© {new Date().getFullYear()} YTStitch — Free YouTube Video & Audio Downloader.</span>
                    <div className="flex items-center gap-4">
                        <a href="#how-it-works" className="hover:text-cloud transition-colors">How It Works</a>
                        <a href="#supported-qualities" className="hover:text-cloud transition-colors">Formats</a>
                        <a href="#faq" className="hover:text-cloud transition-colors">FAQ</a>
                    </div>
                </div>
            </footer>
        </div>
    );
};

export default MainLayout;
