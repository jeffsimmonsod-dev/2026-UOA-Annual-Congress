import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import conferenceConfig from "@/conference.config";
import { removePerson, upsertPerson, type SavedPerson } from "@/utils/myPeople";

/**
 * My People storage: on this phone only (never sent anywhere, no contacts
 * permission). One list per conference.
 */
const KEY = `uoa_my_people_${conferenceConfig.conferenceId}`;

async function read(): Promise<SavedPerson[]> {
  try {
    const raw = Platform.OS === "web" ? (typeof localStorage === "undefined" ? null : localStorage.getItem(KEY)) : await AsyncStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as SavedPerson[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function write(list: SavedPerson[]): Promise<void> {
  const raw = JSON.stringify(list);
  if (Platform.OS === "web") {
    if (typeof localStorage !== "undefined") localStorage.setItem(KEY, raw);
  } else {
    await AsyncStorage.setItem(KEY, raw);
  }
}

export const loadMyPeople = read;

export async function saveToMyPeople(person: SavedPerson): Promise<SavedPerson[]> {
  const next = upsertPerson(await read(), person);
  await write(next);
  return next;
}

export async function deleteFromMyPeople(key: string): Promise<SavedPerson[]> {
  const next = removePerson(await read(), key);
  await write(next);
  return next;
}
