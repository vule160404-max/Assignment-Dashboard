import { Fragment } from 'react';
import { CheckCircle2 } from 'lucide-react';
import type { FullStatsAnalysis } from '../../types/dataLab';
import { fmtNum, fmtP } from '../../lib/statsEngine';

export const DATALAB_TABLE_CAPTURE_IDS = [
  'table-1-cronbach',
  'table-2-correlation',
  'table-3-regression',
  'table-4-group-tests',
] as const;

/** Shared SPSS/APA statistical table cards. Used by DataLabView (Tab 3) and captured/cropped by the Dispatch Office. */
export function DataLabStatTables({ analysis }: { analysis: FullStatsAnalysis }) {
  return (
    <>
          {/* 1. Cronbach's Alpha & Construct Descriptives */}
          <section data-datalab-capture="table-1-cronbach" className="bg-white border border-zinc-200/90 rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-zinc-100 bg-[#F4F7FB]/70">
              <h2 className="text-sm font-bold text-[#0B2559]">
                Bảng 1. Kiểm định Độ tin cậy Thang đo (Cronbach&apos;s Alpha) &amp; Thống kê Mô tả
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-zinc-50 border-b border-zinc-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-bold">Nhân tố / Biến quan sát</th>
                    <th className="px-3 py-2.5 font-mono text-right">Mean</th>
                    <th className="px-3 py-2.5 font-mono text-right">SD</th>
                    <th className="px-3 py-2.5 font-mono text-right">Tương quan biến–tổng</th>
                    <th className="px-3 py-2.5 font-mono text-right">Alpha nếu loại biến</th>
                    <th className="px-4 py-2.5 text-right">Đánh giá</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {analysis.cronbachResults.map((cr) => {
                    const desc = analysis.constructDescriptives.find(
                      (d) => d.code === cr.code
                    );
                    return (
                      <Fragment key={cr.code}>
                        <tr className="bg-blue-50/40 font-bold">
                          <td className="px-4 py-2.5 text-[#0B2559]">
                            {cr.code} — {cr.name} ({cr.itemCount} biến)
                          </td>
                          <td className="px-3 py-2.5 font-mono text-right tabular-nums">
                            {fmtNum(desc?.mean || 0, 2)}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-right tabular-nums">
                            {fmtNum(desc?.sd || 0, 2)}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-right text-zinc-400">
                            Alpha ={' '}
                            {cr.itemCount < 2 ? (
                              <span className="text-slate-500">N/A (1 biến)</span>
                            ) : (
                              <span
                                className={
                                  cr.alpha >= 0.6 ? 'text-emerald-700' : 'text-rose-600'
                                }
                              >
                                {fmtNum(cr.alpha)}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-right text-zinc-400">
                            —
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {cr.itemCount < 2 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-slate-100 text-slate-600">
                                Biến đơn (1 biến)
                              </span>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                                  cr.passed
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-rose-100 text-rose-700'
                                }`}
                              >
                                {cr.passed ? (
                                  <>
                                    <CheckCircle2 className="w-3 h-3" /> Đạt chuẩn
                                  </>
                                ) : (
                                  'Cần kiểm tra'
                                )}
                              </span>
                            )}
                          </td>
                        </tr>
                        {cr.items.map((it) => (
                          <tr key={it.code} className="hover:bg-zinc-50/70">
                            <td className="pl-8 pr-4 py-2 text-slate-700">
                              <span className="font-mono font-semibold text-slate-900 mr-1.5">
                                {it.code}
                              </span>
                              <span className="text-zinc-500">{it.label}</span>
                            </td>
                            <td className="px-3 py-2 font-mono text-right tabular-nums">
                              {fmtNum(it.mean, 2)}
                            </td>
                            <td className="px-3 py-2 font-mono text-right tabular-nums">
                              {fmtNum(it.sd, 2)}
                            </td>
                            <td
                              className={`px-3 py-2 font-mono text-right tabular-nums font-semibold ${
                                cr.itemCount < 2
                                  ? 'text-zinc-400'
                                  : it.flagged
                                    ? 'text-rose-600'
                                    : 'text-slate-800'
                              }`}
                            >
                              {cr.itemCount < 2 ? '—' : fmtNum(it.correctedItemTotal)}
                            </td>
                            <td className="px-3 py-2 font-mono text-right tabular-nums text-zinc-600">
                              {cr.itemCount < 3 || it.alphaIfDeleted === null
                                ? '—'
                                : fmtNum(it.alphaIfDeleted)}
                            </td>
                            <td className="px-4 py-2 text-right text-[11px]">
                              {cr.itemCount < 2 ? (
                                <span className="text-slate-500">Biến đơn</span>
                              ) : it.flagged ? (
                                <span className="text-rose-600 font-semibold">
                                  &lt; 0.30 (Nên loại)
                                </span>
                              ) : (
                                <span className="text-emerald-700">Giữ biến</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* 2. Pearson Correlation Matrix */}
          {analysis.correlationMatrix && (
            <section data-datalab-capture="table-2-correlation" className="bg-white border border-zinc-200/90 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-zinc-100 bg-[#F4F7FB]/70 flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#0B2559]">
                  Bảng 2. Ma trận Tương quan Pearson (r)
                </h2>
                <span className="text-[11px] text-zinc-500">
                  * p &lt; .05 · ** p &lt; .01 (2-tailed)
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-zinc-50 border-b border-zinc-200">
                    <tr>
                      <th className="px-4 py-2.5 font-bold text-slate-700">Nhân tố</th>
                      {analysis.correlationMatrix.constructCodes.map((code) => (
                        <th
                          key={code}
                          className="px-3 py-2.5 font-mono font-bold text-center text-[#0B2559]"
                        >
                          {code}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {analysis.correlationMatrix.constructCodes.map((cA) => (
                      <tr key={cA}>
                        <td className="px-4 py-2.5 font-bold text-slate-900">
                          <span className="font-mono text-[#12489B] mr-1.5">{cA}</span>
                          <span className="font-normal text-zinc-500">
                            {analysis.correlationMatrix!.constructNames[cA]}
                          </span>
                        </td>
                        {analysis.correlationMatrix!.constructCodes.map((cB) => {
                          const cell = analysis.correlationMatrix!.matrix[cA][cB];
                          const isDiag = cA === cB;
                          return (
                            <td
                              key={cB}
                              className={`px-3 py-2.5 font-mono text-center tabular-nums ${
                                isDiag
                                  ? 'text-zinc-400 bg-zinc-50/70'
                                  : cell.p < 0.05
                                  ? 'font-bold text-[#0B2559]'
                                  : 'text-zinc-500'
                              }`}
                            >
                              {isDiag ? '1.000' : `${fmtNum(cell.r)}${cell.stars}`}
                              {!isDiag && (
                                <div className="text-[10px] font-normal text-zinc-400">
                                  ({fmtP(cell.p)})
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* 3. Multiple Linear Regression (OLS) */}
          {analysis.regression && (
            <section data-datalab-capture="table-3-regression" className="bg-white border border-zinc-200/90 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-zinc-100 bg-[#F4F7FB]/70 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-[#0B2559]">
                  Bảng 3. Hồi quy Tuyến tính Đa biến — Biến phụ thuộc:{' '}
                  {analysis.regression.dependentCode} ({analysis.regression.dependentName})
                </h2>
                <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                  <span className="px-2 py-0.5 rounded bg-white border border-zinc-200">
                    R² = <strong>{fmtNum(analysis.regression.rSquare)}</strong>
                  </span>
                  <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-[#12489B]">
                    Adj. R² = <strong>{fmtNum(analysis.regression.adjRSquare)}</strong>
                  </span>
                  <span className="px-2 py-0.5 rounded bg-white border border-zinc-200">
                    DW = <strong>{fmtNum(analysis.regression.durbinWatson, 2)}</strong>
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700">
                    F = <strong>{fmtNum(analysis.regression.anova.fStat, 2)}</strong> (Sig.{' '}
                    {fmtP(analysis.regression.anova.pValue)})
                  </span>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-zinc-50 border-b border-zinc-200 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5 font-bold">Biến độc lập (Giả thuyết)</th>
                      <th className="px-3 py-2.5 font-mono text-right">B</th>
                      <th className="px-3 py-2.5 font-mono text-right">Std. Error</th>
                      <th className="px-3 py-2.5 font-mono text-right">Beta chuẩn hóa</th>
                      <th className="px-3 py-2.5 font-mono text-right">t</th>
                      <th className="px-3 py-2.5 font-mono text-right">Sig. (p)</th>
                      <th className="px-3 py-2.5 font-mono text-right">VIF</th>
                      <th className="px-4 py-2.5 text-right">Kết luận</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    <tr className="text-zinc-500">
                      <td className="px-4 py-2 italic">(Constant / Hằng số)</td>
                      <td className="px-3 py-2 font-mono text-right">
                        {fmtNum(analysis.regression.intercept.b)}
                      </td>
                      <td className="px-3 py-2 font-mono text-right">
                        {fmtNum(analysis.regression.intercept.se)}
                      </td>
                      <td className="px-3 py-2 font-mono text-right">—</td>
                      <td className="px-3 py-2 font-mono text-right">
                        {fmtNum(analysis.regression.intercept.t, 2)}
                      </td>
                      <td className="px-3 py-2 font-mono text-right">
                        {fmtP(analysis.regression.intercept.p)}
                      </td>
                      <td className="px-3 py-2 font-mono text-right">—</td>
                      <td className="px-4 py-2 text-right">—</td>
                    </tr>
                    {analysis.regression.coefficients.map((c) => (
                      <tr key={c.code} className="hover:bg-zinc-50/70">
                        <td className="px-4 py-2.5 font-bold text-slate-900">
                          <span className="font-mono text-[#12489B] mr-1.5">{c.code}</span>
                          {c.name}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-right tabular-nums">
                          {fmtNum(c.b)}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-right tabular-nums text-zinc-500">
                          {fmtNum(c.se)}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-right tabular-nums font-bold text-[#0B2559]">
                          {fmtNum(c.beta)}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-right tabular-nums">
                          {fmtNum(c.t, 2)}
                        </td>
                        <td
                          className={`px-3 py-2.5 font-mono text-right tabular-nums font-semibold ${
                            c.p < 0.05 ? 'text-emerald-700' : 'text-zinc-500'
                          }`}
                        >
                          {fmtP(c.p)}
                        </td>
                        <td
                          className={`px-3 py-2.5 font-mono text-right tabular-nums ${
                            c.vif > 5 ? 'text-rose-600 font-bold' : 'text-slate-700'
                          }`}
                        >
                          {fmtNum(c.vif, 2)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <span
                            title={
                              c.supported
                                ? c.beta < 0
                                  ? 'Tác động ngược chiều có ý nghĩa thống kê (p < 0.05)'
                                  : 'Tác động cùng chiều có ý nghĩa thống kê (p < 0.05)'
                                : 'Không có ý nghĩa thống kê (p >= 0.05)'
                            }
                            className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-bold ${
                              c.supported
                                ? c.beta < 0
                                  ? 'bg-amber-100 text-amber-900'
                                  : 'bg-emerald-100 text-emerald-800'
                                : 'bg-zinc-100 text-zinc-600'
                            }`}
                          >
                            {c.supported
                              ? c.beta < 0
                                ? 'Chấp nhận (-)'
                                : 'Chấp nhận (+)'
                              : 'Bác bỏ'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* 4. Group Difference Tests (T-Test / ANOVA) */}
          {analysis.groupDifferences.length > 0 && (
            <section data-datalab-capture="table-4-group-tests" className="bg-white border border-zinc-200/90 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-zinc-100 bg-[#F4F7FB]/70">
                <h2 className="text-sm font-bold text-[#0B2559]">
                  Bảng 4. Kiểm định Khác biệt theo Nhân khẩu học (T-Test &amp; One-Way ANOVA)
                </h2>
              </div>
              <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3.5">
                {analysis.groupDifferences.map((gd) => (
                  <div
                    key={gd.demographicCode}
                    className="rounded-xl border border-zinc-200/90 p-3.5 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        {gd.demographicLabel}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-zinc-100 font-mono text-[10px] font-bold uppercase text-slate-600">
                        {gd.testType}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-700">
                      {gd.statLabel}({gd.dfLabel}) = <strong>{fmtNum(gd.statValue, 2)}</strong> · Sig. ={' '}
                      <strong className={gd.significant ? 'text-emerald-700' : 'text-zinc-600'}>
                        {fmtP(gd.pValue)}
                      </strong>
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {gd.significant
                        ? 'Có khác biệt có ý nghĩa thống kê (p < 0.05).'
                        : 'Không có khác biệt có ý nghĩa thống kê (p >= 0.05).'}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
    </>
  );
}
