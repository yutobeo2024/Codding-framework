import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { LoansPage } from '../features/loans/ui/index.ts';
import { SignedInAs } from './SignedInAs.tsx';

createRoot(document.getElementById('root')!).render(<StrictMode><SignedInAs /><LoansPage /></StrictMode>);
