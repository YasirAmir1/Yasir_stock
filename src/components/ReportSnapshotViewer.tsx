import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { Download, Loader2, AlertCircle, Image as ImageIcon } from 'lucide-react';

interface ReportSnapshotViewerProps {
  snapshotId: string;
}

interface ReportSnapshotDoc {
  imageDataUrl?: string;
  imageUrl?: string;
  title?: string;
  dateString?: string;
  createdAt?: number;
}

export const ReportSnapshotViewer: React.FC<ReportSnapshotViewerProps> = ({ snapshotId }) => {
  const [snapshot, setSnapshot] = useState<ReportSnapshotDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadSnapshot = async () => {
      try {
        const snap = await getDoc(doc(db, 'report_snapshots', snapshotId));
        if (!active) return;
        if (!snap.exists()) {
          setError('لم يتم العثور على صورة التقرير المطلوبة أو تم حذفها.');
        } else {
          setSnapshot(snap.data() as ReportSnapshotDoc);
        }
      } catch {
        if (active) setError('تعذر تحميل صورة التقرير. يرجى المحاولة لاحقاً.');
      } finally {
        if (active) setLoading(false);
      }
    };
    loadSnapshot();
    return () => {
      active = false;
    };
  }, [snapshotId]);

  const imgSrc = snapshot?.imageUrl || snapshot?.imageDataUrl || '';

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col items-center justify-center p-4" dir="rtl">
      <div className="w-full max-w-5xl bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 bg-emerald-50/70 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-600 text-white">
              <ImageIcon className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-black text-sm sm:text-base text-slate-900">
                {snapshot?.title || 'جدول التقرير الكلي لجميع المندوبين (اليوم الحالي)'}
              </h1>
              {snapshot?.dateString && (
                <p className="text-xs font-bold text-slate-500">التاريخ: {snapshot.dateString}</p>
              )}
            </div>
          </div>

          {imgSrc && (
            <a
              href={imgSrc}
              download={`تقرير_المندوبين_${snapshot?.dateString || 'snapshot'}.jpg`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow-sm transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>تنزيل الصورة</span>
            </a>
          )}
        </div>

        <div className="p-4 sm:p-6 flex items-center justify-center bg-slate-50 min-h-[260px]">
          {loading ? (
            <div className="flex flex-col items-center gap-2 text-slate-500 font-bold text-sm">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
              <span>جاري تحميل صورة التقرير...</span>
            </div>
          ) : error || !imgSrc ? (
            <div className="flex flex-col items-center gap-2 text-rose-600 font-bold text-sm text-center">
              <AlertCircle className="w-7 h-7" />
              <span>{error || 'الصورة غير متوفرة'}</span>
            </div>
          ) : (
            <img
              src={imgSrc}
              alt={snapshot?.title || 'صورة التقرير'}
              className="max-w-full h-auto rounded-xl border border-slate-200 shadow-md"
            />
          )}
        </div>
      </div>
    </div>
  );
};
