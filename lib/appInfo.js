import Constants from "expo-constants";
import { APP_FACTS } from "./appFacts";

// Facts about the app (see lib/appFacts.js) plus the installed version.
export const APP_INFO = {
  ...APP_FACTS,
  version: Constants.expoConfig?.version ?? "1.0.0",
};
