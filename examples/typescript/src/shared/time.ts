// Nơi duy nhất xử lý ngày giờ, dùng chung cho máy chủ và giao diện.
// Thời điểm là Date (UTC). Ngày trên lịch là chuỗi "YYYY-MM-DD" theo TIME_ZONE, so sánh được bằng < và >.
export const TIME_ZONE = 'Asia/Ho_Chi_Minh';

export type Clock = () => Date;
export const systemClock: Clock = () => new Date();

const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Ngày trên lịch ở TIME_ZONE tại một thời điểm. */
export const dateKey = (at: Date) => calendar.format(at);

export function addDays(key: string, days: number) {
  const day = new Date(`${key}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

/** "2026-03-10" thành "10/03/2026". */
export const formatDate = (key: string) => key.split('-').reverse().join('/');
