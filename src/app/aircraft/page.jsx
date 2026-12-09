import { redirect } from 'next/navigation';

// /aircraft is only a prefix for the landing pages; the catalogue lives at /buy.
export default function Page() {
  redirect('/buy');
}
