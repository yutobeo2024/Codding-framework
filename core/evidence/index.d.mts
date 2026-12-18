// Kiểu cho kịch bản TypeScript. Không import Playwright, để bộ khung không phụ thuộc phiên bản của repo.
interface EvidencePage {
  url(): string;
  isClosed(): boolean;
}

interface EvidenceTest {
  step: unknown;
  info: unknown;
  beforeEach: unknown;
  afterEach: unknown;
}

export interface Evidence {
  /**
   * Một bước của ví dụ. who: tên người đang làm. say: câu lời thường, hiện trên trang bằng chứng.
   * Bộ khung chụp sau mỗi bước; màn hình cuối của ví dụ là page của bước cuối cùng.
   */
  step: (page: EvidencePage, who: string, say: string, action: () => unknown) => Promise<void>;
}

/** Gọi một lần ở đầu mỗi tệp kịch bản, không gọi trong tệp phụ: nó gắn việc làm lại dữ liệu và chụp màn hình cuối vào tệp đó. */
export function evidence(test: EvidenceTest): Evidence;
