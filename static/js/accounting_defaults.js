/* exported btsAccountingDefaults */
'use strict';

// Payment details shared by document creation in the browser and the server.
var btsAccountingDefaults = {payment:{
 recipient:'Bremer Badminton Verband e.V.',bank:'Die Sparkasse Bremen AG',
 iban:'DE33 2905 0101 0082 3932 81',bic:'SBREDE22XXX',due_days:14,
}};

if(typeof module!=='undefined'&&module.exports) module.exports=btsAccountingDefaults;
