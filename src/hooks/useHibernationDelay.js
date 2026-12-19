import {useEffect, useState} from 'react';
import {readHibernationDelay} from '../lib/hibernation.mjs';
export default function useHibernationDelay() {
  const [delay, setDelay] = useState(readHibernationDelay);
  useEffect(() => {
    const sync = () => setDelay(readHibernationDelay());
    window.addEventListener('continuum:hibernation-settings', sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('continuum:hibernation-settings', sync); window.removeEventListener('storage', sync); };
  }, []);
  return delay;
}
