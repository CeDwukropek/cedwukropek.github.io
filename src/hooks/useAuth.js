import { createContext, createElement, useContext, useEffect, useState } from "react";
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../config/firebase";

const AuthContext = createContext({ user: null, isAdmin: false, ready: false });

// One auth listener and one admin lookup for the whole app (not one per component).
export function AuthProvider({ children }) {
  const [state, setState] = useState({ user: null, isAdmin: false, ready: false });

  useEffect(
    () =>
      onAuthStateChanged(auth, async (user) => {
        let isAdmin = false;
        if (user) {
          try {
            // Firestore rules allow writes only for users listed in admins/{uid}
            isAdmin = (await getDoc(doc(db, "admins", user.uid))).exists();
          } catch {
            isAdmin = false;
          }
        }
        setState({ user, isAdmin, ready: true });
      }),
    []
  );

  return createElement(AuthContext.Provider, { value: state }, children);
}

export function useAuth() {
  return useContext(AuthContext);
}

export const signInWithGoogle = () =>
  signInWithPopup(auth, new GoogleAuthProvider()).catch((e) => {
    if (e.code !== "auth/popup-closed-by-user") alert(`Logowanie nie powiodło się: ${e.message}`);
  });

export const logOut = () => signOut(auth);
