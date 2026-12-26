import { storageContract } from "../testing/contract";
import { memory } from "./memory";

storageContract("memory", () => memory());
