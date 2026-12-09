import { useState, useEffect, useRef } from "react";
import { collection, onSnapshot, doc } from "firebase/firestore";
import { db } from "../config/firebase";

// Hook do całej kolekcji
export function useFilaments() {
  const [filaments, setFilaments] = useState([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const colRef = collection(db, "filaments");

    const unsubscribe = onSnapshot(colRef, (snapshot) => {
      const data = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      }));
      setFilaments(data);
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);
  return { filaments, loading };
}

// Hook do pojedynczego dokumentu
export function useFilament(id) {
  const [filament, setFilament] = useState(null);
  const [note, setNote] = useState("");
  const [openSections, setOpenSections] = useState({});
  const noteLoadedFor = useRef(null);

  useEffect(() => {
    if (!id) return; // bezpieczny guard wewnątrz efektu

    const docRef = doc(db, "filaments", id);

    const unsubscribe = onSnapshot(docRef, (docSnap) => {
      if (docSnap.exists()) {
        const f = { id: docSnap.id, ...docSnap.data() };
        setFilament(f);

        // Note from Firestore (falls back to an old browser-only note); loaded once per
        // filament so later updates (e.g. quantity from the tracker) don't wipe typing.
        if (noteLoadedFor.current !== id) {
          noteLoadedFor.current = id;
          setNote(f.note ?? localStorage.getItem(`note-${id}`) ?? "");
        }

        if (f.settings) {
          const allOpen = Object.keys(f.settings).reduce((acc, section) => {
            acc[section] = true;
            return acc;
          }, {});
          setOpenSections(allOpen);
        }
      } else {
        setFilament(null);
      }
    });

    // cleanup przy zmianie id albo unmount
    return () => unsubscribe();
  }, [id]);

  return { filament, note, setNote, openSections, setOpenSections };
}
