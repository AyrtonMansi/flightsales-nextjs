import { useState, useEffect, useRef } from 'react';
import { supabase } from '../supabase';
import { isPublicAircraft } from '../aircraftQuery';

// Saved aircraft — heart-icon "save for later" on listing cards.
// Returns both the Set of ids (fast inclusion check) and the full
// listing rows (so the dashboard's Saved tab can render cards
// without an extra fetch).

export function useSavedAircraft(userId) {
  const busy = useRef(new Set());
  const [savedIds, setSavedIds] = useState(new Set());
  const [savedListings, setSavedListings] = useState([]);

  useEffect(() => {
    if (!userId) { setSavedIds(new Set()); setSavedListings([]); return; }
    let current = true;
    async function fetch() {
      const { data } = await supabase
        .from('saved_aircraft')
        .select(`aircraft_id, aircraft:aircraft(*, dealer:dealers(id,name,rating,verified))`)
        .eq('user_id', userId);
      if (current && data) {
        setSavedIds(new Set(data.map(s => s.aircraft_id)));
        setSavedListings(data.map(s => s.aircraft).filter(isPublicAircraft));
      }
    }
    fetch();
    return () => { current = false; };
  }, [userId]);

  const toggleSave = async (aircraftId) => {
    if (!userId || busy.current.has(aircraftId)) return null;
    busy.current.add(aircraftId);
    try {
      const isSaved = savedIds.has(aircraftId);
      if (isSaved) {
        const { error } = await supabase.from('saved_aircraft').delete().eq('user_id', userId).eq('aircraft_id', aircraftId).select('aircraft_id').single();
        if (error) throw error;
        setSavedIds(prev => { const n = new Set(prev); n.delete(aircraftId); return n; });
        setSavedListings(prev => prev.filter(l => l.id !== aircraftId));
        return false;
      } else {
        const { error } = await supabase.from('saved_aircraft').insert({ user_id: userId, aircraft_id: aircraftId });
        if (error) throw error;
        setSavedIds(prev => new Set([...prev, aircraftId]));
        const { data } = await supabase
          .from('aircraft')
          .select(`*, dealer:dealers(id,name,rating,verified)`)
          .eq('id', aircraftId)
          .single();
        if (isPublicAircraft(data)) setSavedListings(prev => [...prev, data]);
        return true;
      }
    } finally { busy.current.delete(aircraftId); }
  };

  return { savedIds, savedListings, toggleSave };
}
