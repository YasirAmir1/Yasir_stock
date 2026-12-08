import React, { useState, useEffect, useRef } from 'react';
import { ArrowUp } from 'lucide-react';
import { useSales } from '../context/SalesContext';

export const ScrollToTopButton: React.FC = () => {
  const [isVisible, setIsVisible] = useState(false);
  const { showQuickAdd, activeTab } = useSales();
  const lastScrollYRef = useRef(0);

  useEffect(() => {
    lastScrollYRef.current = Math.max(0, window.scrollY || document.documentElement.scrollTop || 0);

    const handleScroll = () => {
      const currentScrollY = Math.max(0, window.scrollY || document.documentElement.scrollTop || 0);
      const diff = currentScrollY - lastScrollYRef.current;

      // If user is near the top (less than 150px), hide button
      if (currentScrollY < 150) {
        setIsVisible(false);
      } else if (diff < -6) {
        // Scrolling UP -> SHOW button
        setIsVisible(true);
      } else if (diff > 6) {
        // Scrolling DOWN -> HIDE button
        setIsVisible(false);
      }

      lastScrollYRef.current = currentScrollY;
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    setIsVisible(false);
    lastScrollYRef.current = 0;
  }, [activeTab]);

  const scrollToTop = () => {
    setIsVisible(false);
    window.scrollTo({
      top: 0,
      behavior: 'smooth',
    });
  };

  const isQuickAddActive = activeTab === 'products' && showQuickAdd;

  return (
    <button
      type="button"
      onClick={scrollToTop}
      aria-label="العودة للأعلى"
      className={`fixed left-3 sm:left-6 z-[60] p-2 sm:p-3 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg sm:shadow-xl hover:shadow-2xl transition-all duration-300 transform flex items-center justify-center border sm:border-2 border-emerald-400/40 group cursor-pointer ${
        isVisible
          ? 'opacity-100 translate-y-0 pointer-events-auto scale-100'
          : 'opacity-0 translate-y-4 pointer-events-none scale-75'
      } ${
        isQuickAddActive 
          ? 'bottom-[126px] sm:bottom-[72px]' 
          : 'bottom-20 sm:bottom-6'
      }`}
      title="العودة للأعلى"
    >
      <ArrowUp className="w-4 h-4 sm:w-5 sm:h-5 transition-transform group-hover:-translate-y-0.5" />
    </button>
  );
};
