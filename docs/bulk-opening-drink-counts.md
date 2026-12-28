# Count the drinks first

This is a scoped setup flow, not operational inventory. It shows every selected
catalogue drink and prior saves. Use full crates and loose bottles for verified
crate sizes, cartons and loose cans for matching can formats, and packs and
loose bottles for matching PET formats. Record individual units if there is no
confirmed count pack. Blank fields defer a row; explicit zero is saved; an
invalid row aborts the whole batch. Old Goldberg observations are read from their
original journal.

The 25 additional capacity records are count-only. Fifteen crate sizes come
from the operator and ten carton/PET packs from supplier evidence recorded with
the migration. They are not crate exchange mappings or proof of physical stock.
4th Street, Chamdor, Guinness Smooth, Ice Black and Maltina PET 25 cl still use
individual counts until the precise format is confirmed. Already saved unit-only
counts keep their exact original numbers and are not converted to crates.

The new count list replaces single-drink empties for the opted-in depot. Shared
empties by brewery, prices, finalization and sales are separate; an outstanding
draft still blocks activation. The count-pack migration does not change a
feature gate or write stock, empties or sale data, and is excluded from
production release planning until explicitly authorized. Deploy the compatible
app first so carton counts render with the right units.

A saved opening count can be corrected without replacing its original record.
The correction keeps the saved pack format, appends an audit entry and rejects
an edit if another tab has already changed the count. This works for the
original Goldberg journal and for list counts. The original record and
corrections remain provisional; neither posts inventory. The correction
migration depends on the count-pack schema; release both app versions before
applying the two migrations in order.

After all selected drinks shown on the device are counted, **Finish drink
counts** returns to the setup checklist. Open the empty-crate page as a
separate checklist action. Its three manual inputs record the physical crates on
hand, grouped once per brewery, with explicit zero distinct from uncounted. The
same owner/setup scope governs its read and write. A stale form is rejected
atomically. The observations do not assign individual crate types, count empty
bottles, settle obligations, or post stock. Pricing remains a separate step.
