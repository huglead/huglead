import { registerRoot } from "remotion";
import { Root } from "./Root";
import { setUpPage } from "./setup";
import "./styles.css";

setUpPage();
registerRoot(Root);
