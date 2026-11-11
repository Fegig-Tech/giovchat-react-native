import { createContext, useContext } from "react";
import { resolveStyleOverrides } from "../styleOverrides";

export const WidgetStylesContext = createContext(resolveStyleOverrides(undefined));
export const useWidgetStyles = () => useContext(WidgetStylesContext);
