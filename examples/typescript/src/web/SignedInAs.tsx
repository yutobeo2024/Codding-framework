import { useEffect, useState } from 'react';

async function loadName(): Promise<string | null> {
  const res = await fetch('/api/me');
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`Máy chủ báo lỗi ${res.status}`); // máy chủ hỏng thì chưa biết, không phải là chưa đăng nhập
  const body: unknown = await res.json();
  return typeof body === 'object' && body !== null && 'name' in body && typeof body.name === 'string' ? body.name : null;
}

/** Ai đang đăng nhập. Nhìn trang, hay nhìn ảnh chụp trang, là biết đang xem dữ liệu của ai. */
export function SignedInAs() {
  const [text, setText] = useState('Đang tải…');
  useEffect(() => {
    loadName().then((name) => setText(name ? `Đang đăng nhập: ${name}` : 'Chưa đăng nhập'), () => setText('Không hỏi được máy chủ'));
  }, []);
  return <p>{text}</p>;
}
