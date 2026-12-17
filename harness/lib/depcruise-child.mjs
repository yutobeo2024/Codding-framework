// Chạy dependency-cruiser của repo đích trong tiến trình riêng, thư mục làm việc là gốc repo đó.
// Nhận đề bài JSON ở stdin: { tool, tsConfigReader, scans: [{ entries, tsConfig, options }] }.
// In ra stdout: { typescript, extensions, scans: [[{ source, dependencies }]] }.
import fs from 'node:fs';

const request = JSON.parse(fs.readFileSync(0, 'utf8'));
const { cruise, allExtensions, getAvailableTranspilers } = await import(request.tool);
const { default: readTsConfig } = await import(request.tsConfigReader);

const scans = [];
for (const { entries, tsConfig, options } of request.scans) {
  const parsed = tsConfig ? readTsConfig(tsConfig) : undefined;
  // Không biết cách biên dịch thật (verbatimModuleSyntax) thì lượt quét bỏ qua kiểu sẽ xanh giả.
  if (!options.tsPreCompilationDeps && parsed?.projectReferences?.length && !parsed.fileNames.length) {
    throw new Error(`${tsConfig} chỉ trỏ sang project khác; khai "tsconfig" của package trong harness.json là tệp có compilerOptions của giao diện`);
  }
  const { output } = await cruise(entries, {
    ...options,
    ...(tsConfig ? { tsConfig: { fileName: tsConfig } } : {}),
  }, {}, { tsConfig: parsed });
  scans.push(output.modules.map(({ source, dependencies }) => ({
    source,
    dependencies: dependencies.map(({ module, resolved, couldNotResolve }) => ({ module, resolved, couldNotResolve })),
  })));
}

process.stdout.write(JSON.stringify({
  typescript: getAvailableTranspilers().find((t) => t.name === 'typescript')?.available ?? false,
  extensions: allExtensions.filter((e) => e.available).map((e) => e.extension),
  scans,
}));
