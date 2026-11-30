import { ApplicationConfig, ErrorHandler, provideBrowserGlobalErrorListeners } from '@angular/core';
import { WindowErrors } from './core/window-errors';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // errors in the window come up as a notice with Copy (an installed Termwright has no console to look at)
    { provide: ErrorHandler, useClass: WindowErrors },
  ]
};
