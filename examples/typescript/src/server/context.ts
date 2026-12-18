import type { Clock } from '../shared/time.ts';
import type { Db } from './db/client.ts';

/** Người đang hỏi. Hàm nào đọc hay ghi dữ liệu của khách đều nhận nó và lọc theo nó. */
export interface Viewer {
  id: number;
  name: string;
}

export type AppEnv = {
  Variables: { db: Db; clock: Clock; viewer: Viewer };
};
