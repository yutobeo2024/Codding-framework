import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { LoansPage } from '../features/loans/ui/index.ts';

createRoot(document.getElementById('root')!).render(<StrictMode><LoansPage /></StrictMode>);
