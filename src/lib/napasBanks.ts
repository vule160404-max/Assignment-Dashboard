export interface NapasBankItem {
  bin: string;
  shortName: string;
  code: string;
  name: string;
}

export const NAPAS_BANKS: NapasBankItem[] = [
  { bin: '970436', shortName: 'Vietcombank', code: 'VCB', name: 'Ngân hàng TMCP Ngoại thương Việt Nam' },
  { bin: '970407', shortName: 'Techcombank', code: 'TCB', name: 'Ngân hàng TMCP Kỹ thương Việt Nam' },
  { bin: '970422', shortName: 'MBBank', code: 'MB', name: 'Ngân hàng TMCP Quân đội' },
  { bin: '970416', shortName: 'ACB', code: 'ACB', name: 'Ngân hàng TMCP Á Châu' },
  { bin: '970418', shortName: 'BIDV', code: 'BIDV', name: 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam' },
  { bin: '970415', shortName: 'VietinBank', code: 'ICB', name: 'Ngân hàng TMCP Công thương Việt Nam' },
  { bin: '970432', shortName: 'VPBank', code: 'VPB', name: 'Ngân hàng TMCP Việt Nam Thịnh Vượng' },
  { bin: '970423', shortName: 'TPBank', code: 'TPB', name: 'Ngân hàng TMCP Tiên Phong' },
  { bin: '970403', shortName: 'Sacombank', code: 'STB', name: 'Ngân hàng TMCP Sài Gòn Thương Tín' },
  { bin: '970405', shortName: 'Agribank', code: 'VBA', name: 'Ngân hàng Nông nghiệp và Phát triển Nông thôn' },
  { bin: '970441', shortName: 'VIB', code: 'VIB', name: 'Ngân hàng TMCP Quốc tế Việt Nam' },
  { bin: '970437', shortName: 'HDBank', code: 'HDB', name: 'Ngân hàng TMCP Phát triển TP.HCM' },
  { bin: '970448', shortName: 'OCB', code: 'OCB', name: 'Ngân hàng TMCP Phương Đông' },
  { bin: '970426', shortName: 'MSB', code: 'MSB', name: 'Ngân hàng TMCP Hàng Hải Việt Nam' },
  { bin: '970443', shortName: 'SHB', code: 'SHB', name: 'Ngân hàng TMCP Sài Gòn - Hà Nội' },
  { bin: '970431', shortName: 'Eximbank', code: 'EIB', name: 'Ngân hàng TMCP Xuất Nhập khẩu Việt Nam' },
  { bin: '970440', shortName: 'SeABank', code: 'SEAB', name: 'Ngân hàng TMCP Đông Nam Á' },
  { bin: '970428', shortName: 'NamABank', code: 'NAB', name: 'Ngân hàng TMCP Nam Á' },
  { bin: '970449', shortName: 'LPBank', code: 'LPB', name: 'Ngân hàng TMCP Lộc Phát Việt Nam' },
  { bin: '970414', shortName: 'OCEANBANK', code: 'OJB', name: 'Ngân hàng TM TNHH MTV Đại Dương' },
  { bin: '970454', shortName: 'BVBank', code: 'VCCB', name: 'Ngân hàng TMCP Bản Việt (Timo)' },
  { bin: '546034', shortName: 'CAKE by VPBank', code: 'CAKE', name: 'Ngân hàng số CAKE by VPBank' },
  { bin: '546035', shortName: 'Ubank by VPBank', code: 'UBANK', name: 'Ngân hàng số Ubank by VPBank' },
  { bin: '970424', shortName: 'ShinhanBank', code: 'SHBVN', name: 'Ngân hàng TNHH MTV Shinhan Việt Nam' },
  { bin: '970457', shortName: 'Woori', code: 'WVN', name: 'Ngân hàng TNHH MTV Woori Việt Nam' },
  { bin: '970406', shortName: 'DongABank', code: 'DOB', name: 'Ngân hàng TMCP Đông Á' },
  { bin: '970409', shortName: 'BacABank', code: 'BAB', name: 'Ngân hàng TMCP Bắc Á' },
  { bin: '970412', shortName: 'PVcomBank', code: 'PVCB', name: 'Ngân hàng TMCP Đại Chúng Việt Nam' },
  { bin: '970419', shortName: 'NCB', code: 'NCB', name: 'Ngân hàng TMCP Quốc Dân' },
  { bin: '970425', shortName: 'ABBANK', code: 'ABB', name: 'Ngân hàng TMCP An Bình' },
  { bin: '970427', shortName: 'VietABank', code: 'VAB', name: 'Ngân hàng TMCP Việt Á' },
  { bin: '970429', shortName: 'SCB', code: 'SCB', name: 'Ngân hàng TMCP Sài Gòn' },
  { bin: '970430', shortName: 'PGBank', code: 'PGB', name: 'Ngân hàng TMCP Thịnh vượng và Phát triển' },
  { bin: '970433', shortName: 'VietBank', code: 'VIETBANK', name: 'Ngân hàng TMCP Việt Nam Thương Tín' },
  { bin: '970438', shortName: 'BaoVietBank', code: 'BVB', name: 'Ngân hàng TMCP Bảo Việt' },
  { bin: '970452', shortName: 'KienLongBank', code: 'KLB', name: 'Ngân hàng TMCP Kiên Long' },
  { bin: '970400', shortName: 'SaigonBank', code: 'SGICB', name: 'Ngân hàng TMCP Sài Gòn Công Thương' },
  { bin: '970458', shortName: 'UOB', code: 'UOB', name: 'Ngân hàng United Overseas Bank Việt Nam' },
  { bin: '422589', shortName: 'CIMB', code: 'CIMB', name: 'Ngân hàng TNHH MTV CIMB Việt Nam' },
  { bin: '970439', shortName: 'PublicBank', code: 'PBVN', name: 'Ngân hàng TNHH MTV Public Việt Nam' },
  { bin: '970455', shortName: 'IBK', code: 'IBK', name: 'Ngân hàng Công nghiệp Hàn Quốc' },
  { bin: '970462', shortName: 'Kookmin', code: 'KB', name: 'Ngân hàng Kookmin Việt Nam' },
];

export function findNapasBank(query: string): NapasBankItem | undefined {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return undefined;
  return NAPAS_BANKS.find(
    (b) =>
      b.bin === q ||
      b.shortName.toLowerCase() === q ||
      b.code.toLowerCase() === q ||
      b.name.toLowerCase().includes(q) ||
      b.shortName.toLowerCase().includes(q)
  );
}
