import { loggerContract } from "../testing/contract";
import { consoleLogger } from "./console";

loggerContract("console", () => consoleLogger());
