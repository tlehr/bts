/* exported btsRegistrationStatusIdentity */
'use strict';
var btsRegistrationStatusIdentity = function(status, tournament, entry, player, eventName) {
 if (!status || !player) return false;
 const norm=btsRegistrationStatusIdentity.normalize;
 if (status.tournament_guid && norm(status.tournament_guid)!==norm(tournament?.tguid)) return false;
 const name=player.name || [player.firstname,player.lastname||player.surname].filter(Boolean).join(' ');
 // BTP numerical IDs are reused by other tournament files. A matching ID alone is insufficient.
 if (!norm(status.player_name) || norm(status.player_name)!==norm(name)) return false;
 if (status.player_id!=null && player.btp_id!=null && String(status.player_id)!==String(player.btp_id)) return false;
 if (status.stage_entry_id!=null && String(status.stage_entry_id)!==String(entry?.stage_entry_id)) return false;
 if (status.entry_id!=null && String(status.entry_id)!==String(entry?.entry_id)) return false;
 if (eventName!==undefined && norm(status.event_name)!==norm(eventName)) return false;
 return true;
};
btsRegistrationStatusIdentity.normalize = value => String(value || '').trim().replace(/\s+/g,' ').toLocaleLowerCase('de');
if(typeof module!=='undefined'&&module.exports) module.exports=btsRegistrationStatusIdentity;
