import { Config } from "@remotion/cli/config";
import { browserSettings } from "./browser";
import { env } from "./env";
import { ENV_FILE, webpackOverride } from "./webpack-override";

const STUDIO_PORT_STEP = 5000;

Config.overrideWebpackConfig(webpackOverride());
Config.setBrowserExecutable(browserSettings.browserExecutable);
Config.setChromeMode(browserSettings.chromeMode);
Config.setDotEnvLocation(ENV_FILE);
Config.setEntryPoint("src/index.ts");
Config.setPublicDir("out/public");
Config.setStudioPort(env.WEB_PORT + STUDIO_PORT_STEP);
