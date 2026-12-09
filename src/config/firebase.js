import { initializeApp } from "firebase/app";
import { initializeFirestore, memoryLocalCache } from "firebase/firestore";
import { getAuth } from "firebase/auth";
// config.json: the web app config (Firebase console -> Project settings -> General ->
// Your apps -> Config). Not secret. The Python scripts use a different file, the
// service account key python/key.json, which is secret.
import config from "./config.json" with { type: "json" };

const app = initializeApp(config);

export const db = initializeFirestore(app, {
    // Enable offline data persistance with in-memory cache
    // (data will be lost when the page is refreshed or closed)
    // For persistent cache, consider using IndexedDB or LocalStorage
    // TODO change to persistent cache in future
    // Still does not generate as much reads as without cache
  localCache: memoryLocalCache(),
});

export const auth = getAuth(app);
