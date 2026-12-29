import React, { useEffect, useRef } from 'react';
import { FileText, BarChart2, Package, MapPin, History, RotateCcw, Layers, Shield, AlertTriangle, FileSpreadsheet, Target, TrendingUp, Award, PieChart } from 'lucide-react';
import { AppTab } from '../types';

interface BottomNavProps {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  isDarkMode: boolean;
  setShowQuickAdd?: (show: boolean) => void;
  isAdmin?: boolean;
  isStrictAdmin?: boolean;
  canAccessItemTracking?: boolean;
  isSauceUser?: boolean;
}

export const BottomNav: React.FC<BottomNavProps> = ({ 
  activeTab, 
  setActiveTab, 
  isDarkMode, 
  setShowQuickAdd, 
  isAdmin, 
  isStrictAdmin,
  canAccessItemTracking,
  isSauceUser 
}) => {
  const activeTabRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (activeTabRef.current) {
      activeTabRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [activeTab]);

  const tabs = isSauceUser
    ? [
        { id: 'products', label: 'المنتجات', icon: Package },
        { id: 'item_tracking', label: 'الأصناف', icon: Layers },
      ]
    : [
        { id: 'entry', label: 'الفواتير', icon: FileText },
        { id: 'routes', label: 'المسارات', icon: MapPin },

        { id: 'report_11', label: 'التقارير', icon: FileSpreadsheet },
        { id: 'penalties', label: 'التقييم', icon: Award },
        { id: 'products', label: 'المنتجات', icon: Package },
        { id: 'returns', label: 'المرتجعات', icon: RotateCcw },
        { id: 'qc', label: 'تعويضات', icon: AlertTriangle },
        { id: 'additional_target', label: 'الاضافي', icon: Target },
        ...(canAccessItemTracking ? [{ id: 'item_tracking', label: 'الأصناف', icon: Layers }] : []),
        ...((isStrictAdmin ?? isAdmin) ? [{ id: 'forecast', label: 'فوركاست', icon: TrendingUp }] : []),
        ...(isStrictAdmin ? [{ id: 'target_distribution', label: 'التاركت', icon: PieChart }] : []),
        ...(isAdmin ? [{ id: 'old_invoices', label: 'الارشفة', icon: History }] : []),
        ...((isStrictAdmin ?? isAdmin) ? [{ id: 'admin', label: 'الإدارة', icon: Shield }] : []),
      ];

  const fitTabsWithoutScroll = tabs.length <= 8;

  return (
    <div className={`fixed bottom-0 left-0 right-0 z-50 sm:hidden border-t shadow-lg ${isDarkMode ? 'bg-[#020617] border-slate-700/90' : 'bg-white border-slate-200'}`}>
      <div
        className={`flex items-center justify-between gap-0.5 px-1 py-1.5 pb-2 ${
          fitTabsWithoutScroll ? 'overflow-x-hidden' : 'overflow-x-auto no-scrollbar'
        }`}
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={isActive ? activeTabRef : null}
              onClick={() => {
                if (tab.id === 'products' && setShowQuickAdd) setShowQuickAdd(false);
                if (tab.id === 'routes' && typeof window !== 'undefined') {
                  window.dispatchEvent(new CustomEvent('routes-tab-activated'));
                }
                setActiveTab(tab.id as AppTab);
              }}
              className={`flex flex-col items-center justify-center py-1 px-0.5 text-[8.5px] font-black transition-all rounded-xl border-2 ${
                fitTabsWithoutScroll ? 'flex-1 min-w-0' : 'shrink-0 min-w-[42px] px-1'
              } ${
                isActive
                  ? isDarkMode
                    ? 'bg-emerald-950/90 border-emerald-400 text-emerald-200 shadow-md'
                    : 'bg-emerald-50 border-emerald-700 text-emerald-900 shadow-md'
                  : isDarkMode
                  ? 'border-slate-800/70 bg-slate-900/50 text-slate-200 hover:text-white hover:bg-slate-800 hover:border-slate-600'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
              }`}
              title={tab.label}
            >
              <Icon className={`w-3.5 h-3.5 mb-0.5 transition-transform ${isActive ? 'scale-110 text-emerald-600 dark:text-emerald-400' : ''}`} />
              <span className={`truncate w-full text-center leading-tight tracking-tight ${isActive ? 'font-black' : 'font-extrabold'}`}>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

