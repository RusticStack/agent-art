| case | op | in tris | robust | BSP | manifold (UV + faceID + runs) | manifold, positions only | volume robust / manifold |
|---|---|---|---|---|---|---|---|
| boxes-offset | union | 24 | 2 ms, 48 tris | 1 ms, 104 tris | 1 ms, 36 tris | 1 ms, 36 tris | 1720000.00 / 1720000.00 |
| boxes-offset | subtract | 24 | 2 ms, 36 tris | 1 ms, 70 tris | 1 ms, 24 tris | 1 ms, 24 tris | 720000.00 / 720000.00 |
| boxes-offset | intersect | 24 | 2 ms, 24 tris | 1 ms, 36 tris | 1 ms, 12 tris | 1 ms, 12 tris | 280000.00 / 280000.00 |
| cyl-box | union | 172 | 12 ms, 428 tris | 6 ms, 970 tris | 4 ms, 300 tris | 6 ms, 300 tris | 1124857.81 / 1124857.81 |
| cyl-box | subtract | 172 | 12 ms, 304 tris | 7 ms, 846 tris | 4 ms, 176 tris | 4 ms, 176 tris | 875142.19 / 875142.19 |
| cyl-box | intersect | 172 | 13 ms, 256 tris | 4 ms, 280 tris | 3 ms, 128 tris | 4 ms, 128 tris | 124857.81 / 124857.81 |
| sphere-box | union | 1152 | 35 ms, 1180 tris | 45 ms, 3644 tris | 9 ms, 1100 tris | 8 ms, 1068 tris | 1022340.14 / 1022340.14 |
| sphere-box | subtract | 1152 | 24 ms, 444 tris | 40 ms, 2636 tris | 6 ms, 364 tris | 6 ms, 332 tris | 132000.73 / 132000.73 |
| sphere-box | intersect | 1152 | 28 ms, 460 tris | 23 ms, 594 tris | 7 ms, 380 tris | 6 ms, 348 tris | 379999.27 / 379999.27 |
| hull-box | union | 1488 | 32 ms, 1546 tris | 196 ms, 18001 tris **OPEN 42/nm 11** | 12 ms, 1530 tris | 10 ms, 1526 tris | 488239.40 / 488239.40 |
| hull-box | subtract | 1488 | 27 ms, 1530 tris | 184 ms, 15693 tris **OPEN 54/nm 3** | 12 ms, 1514 tris | 11 ms, 1510 tris | 409596.20 / 409596.20 |
| hull-box | intersect | 1488 | 22 ms, 174 tris | 83 ms, 1057 tris **OPEN 50/nm 3** | 8 ms, 158 tris | 9 ms, 154 tris | 38086.59 / 38086.59 |
| cutters-50 | union | 5800 | 370 ms, 15704 tris | 207 ms, 42040 tris | 55 ms, 10760 tris | 80 ms, 10760 tris | 4197791.45 / 4197791.52 |
| cutters-50 | subtract | 5800 | 354 ms, 11104 tris | 180 ms, 31364 tris | 42 ms, 6160 tris | 43 ms, 6160 tris | 3601472.37 / 3601472.32 |
| cutters-50 | intersect | 5800 | 269 ms, 9568 tris | 103 ms, 12092 tris | 34 ms, 4624 tris | 42 ms, 4624 tris | 238527.63 / 238527.68 |
| touch-face | union | 24 | 3 ms, 20 tris | 1 ms, 20 tris | 1 ms, 20 tris | 1 ms, 20 tris | 2000.00 / 2000.00 |
| touch-face | subtract | 24 | 2 ms, 12 tris | 1 ms, 12 tris | 1 ms, 12 tris | 1 ms, 12 tris | 1000.00 / 1000.00 |
| touch-face | intersect | 24 | 2 ms, 0 tris | 0 ms, 0 tris | 0 ms, 0 tris | 0 ms, 0 tris | 0.00 / 0.00 |
| flush-faces | union | 24 | 3 ms, 44 tris | 1 ms, 36 tris | 1 ms, 24 tris | 1 ms, 24 tris | 1500.00 / 1500.00 |
| flush-faces | subtract | 24 | 3 ms, 20 tris | 1 ms, 24 tris | 1 ms, 12 tris | 2 ms, 12 tris | 500.00 / 500.00 |
| flush-faces | intersect | 24 | 4 ms, 28 tris | 1 ms, 24 tris | 1 ms, 12 tris | 1 ms, 12 tris | 500.00 / 500.00 |
| share-edge | union | 24 | 2 ms, 24 tris **OPEN 0/nm 1** | 1 ms, 24 tris **OPEN 0/nm 1** | 1 ms, 24 tris **OPEN 0/nm 1** | 1 ms, 24 tris **OPEN 0/nm 1** | 2000.00 / 2000.00 |
| share-edge | subtract | 24 | 2 ms, 12 tris | 1 ms, 12 tris | 1 ms, 12 tris | 0 ms, 12 tris | 1000.00 / 1000.00 |
| share-edge | intersect | 24 | 2 ms, 0 tris | 0 ms, 0 tris | 0 ms, 0 tris | 0 ms, 0 tris | 0.00 / 0.00 |
| sliver-1e-3 | union | 24 | 2 ms, 36 tris | 2 ms, 80 tris | 1 ms, 28 tris | 1 ms, 28 tris | 1360000.00 / 1360000.00 |
| sliver-1e-3 | subtract | 24 | 2 ms, 36 tris | 2 ms, 80 tris | 1 ms, 28 tris | 1 ms, 28 tris | 999996.40 / 999996.40 |
| sliver-1e-3 | intersect | 24 | 2 ms, 20 tris | 1 ms, 24 tris | 1 ms, 12 tris | 0 ms, 12 tris | 3.60 / 3.60 |
| sliver-1e-5 | union | 24 | 1 ms, 28 tris | 1 ms, 44 tris **OPEN 8/nm 0** | 1 ms, 28 tris | 1 ms, 28 tris | 1359999.97 / 1360000.00 |
| sliver-1e-5 | subtract | 24 | 2 ms, 20 tris | 1 ms, 12 tris | 1 ms, 20 tris | 0 ms, 20 tris | 999999.93 / 999999.95 |
| sliver-1e-5 | intersect | 24 | 2 ms, 0 tris | 0 ms, 0 tris | 1 ms, 0 tris | 0 ms, 0 tris | 0.00 / 0.00 |
| rod-0.01 | union | 24 | 4 ms, 60 tris | 1 ms, 100 tris | 1 ms, 44 tris | 1 ms, 44 tris | 1000000.00 / 1000000.00 |
| rod-0.01 | subtract | 24 | 3 ms, 48 tris | 2 ms, 88 tris | 1 ms, 32 tris | 1 ms, 32 tris | 999999.99 / 999999.99 |
| rod-0.01 | intersect | 24 | 2 ms, 28 tris | 1 ms, 36 tris | 1 ms, 12 tris | 1 ms, 12 tris | 0.01 / 0.01 |
| open-shell | union | 52 | 3 ms, 82 tris **OPEN 6/nm 12** | 1 ms, 107 tris **OPEN 11/nm 0** | throws "Not manifold" | throws "Not manifold" |  |
| open-shell | subtract | 52 | 4 ms, 44 tris **OPEN 18/nm 0** | 1 ms, 93 tris **OPEN 11/nm 0** | throws "Not manifold" | throws "Not manifold" |  |
| open-shell | intersect | 52 | 2 ms, 20 tris **OPEN 16/nm 0** | 1 ms, 46 tris **OPEN 8/nm 0** | throws "Not manifold" | throws "Not manifold" |  |
| sphere-box-10k | union | 9770 | 200 ms, 7670 tris | 1452 ms, 43669 tris **OPEN 3/nm 0** | 67 ms, 7376 tris (in 42 / op 11 / out 16) | 50 ms, 7076 tris | 2717855.25 / 2717855.25 |
| sphere-box-10k | subtract | 9770 | 187 ms, 4848 tris | 958 ms, 40397 tris **OPEN 3/nm 0** | 40 ms, 4554 tris (in 22 / op 9 / out 9) | 39 ms, 4254 tris | 580068.09 / 580068.09 |
| sphere-box-10k | intersect | 9770 | 144 ms, 4376 tris | 773 ms, 4993 tris **OPEN 3/nm 0** | 36 ms, 4082 tris (in 22 / op 8 / out 6) | 29 ms, 3792 tris | 1147931.91 / 1147931.91 |
| sphere-box-100k | union | 100428 | 1218 ms, 70784 tris | crash (stack overflow) | 357 ms, 69858 tris (in 180 / op 69 / out 83) | 371 ms, 68862 tris | 2722316.37 / 2722316.37 |
| sphere-box-100k | subtract | 100428 | 1187 ms, 41812 tris | n/a | 295 ms, 40886 tris (in 187 / op 47 / out 51) | 220 ms, 39890 tris | 578358.78 / 578358.78 |
| sphere-box-100k | intersect | 100428 | 1040 ms, 36884 tris | n/a | 269 ms, 35962 tris (in 189 / op 44 / out 38) | 216 ms, 34970 tris | 1149641.22 / 1149641.22 |
| sphere-box-1M | union | 998534 | 17936 ms, 679606 tris | n/a | 4356 ms, 676684 tris (in 2588 / op 709 / out 1228) | 3662 ms, 673514 tris | 2722774.06 / 2722774.07 |
| sphere-box-1M | subtract | 998534 | 14666 ms, 390185 tris **OPEN 5/nm 0** | n/a | 4032 ms, 387270 tris (in 3010 / op 489 / out 752) | 3479 ms, 384100 tris | 578183.93 / 578183.93 |
| sphere-box-1M | intersect | 998534 | 16294 ms, 341789 tris **OPEN 5/nm 0** | n/a | 3509 ms, 338870 tris (in 2592 / op 561 / out 709) | 3100 ms, 335728 tris | 1149816.07 / 1149816.07 |
| sphere-sphere-10k | union | 9940 | 172 ms, 7910 tris | 5310 ms, 92912 tris | 50 ms, 7906 tris (in 23 / op 9 / out 17) | 37 ms, 7906 tris | 5079851.21 / 5079851.22 |
| sphere-sphere-10k | subtract | 9940 | 131 ms, 7024 tris | 3703 ms, 65450 tris | 46 ms, 7020 tris (in 23 / op 9 / out 14) | 37 ms, 7020 tris | 2942064.05 / 2942064.06 |
| sphere-sphere-10k | intersect | 9940 | 130 ms, 3542 tris | 3152 ms, 3826 tris | 34 ms, 3538 tris (in 23 / op 6 / out 5) | 35 ms, 3538 tris | 1233301.49 / 1233301.50 |
| sphere-sphere-100k | union | 99456 | 1663 ms, 74012 tris | n/a | 433 ms, 74004 tris (in 243 / op 77 / out 117) | 452 ms, 74004 tris | 5092910.01 / 5092910.02 |
| sphere-sphere-100k | subtract | 99456 | 1410 ms, 65328 tris | n/a | 465 ms, 65320 tris (in 273 / op 79 / out 121) | 379 ms, 65320 tris | 2948952.42 / 2948952.42 |
| sphere-sphere-100k | intersect | 99456 | 1549 ms, 30172 tris | n/a | 326 ms, 30164 tris (in 206 / op 45 / out 46) | 316 ms, 30164 tris | 1238464.74 / 1238464.74 |
| sphere-sphere-1M | union | 998284 | 20340 ms, 726856 tris | n/a | 4016 ms, 726842 tris (in 2403 / op 740 / out 1088) | 5189 ms, 726842 tris | 5094248.69 / 5094248.70 |
| sphere-sphere-1M | subtract | 998284 | 22594 ms, 640298 tris | n/a | 4197 ms, 640284 tris (in 2597 / op 645 / out 975) | 3707 ms, 640284 tris | 2949658.56 / 2949658.57 |
| sphere-sphere-1M | intersect | 998284 | 11415 ms, 286336 tris **OPEN 12/nm 0** | n/a | 3253 ms, 286326 tris (in 2326 / op 429 / out 450) | 3014 ms, 286326 tris | 1238994.03 / 1238994.03 |
| cutters-50-100k | union | 138600 | 7471 ms, 301048 tris | n/a | 1178 ms, 219544 tris (in 258 / op 658 / out 267) | 812 ms, 217544 tris | 4201896.59 / 4201896.66 |
| cutters-50-100k | subtract | 138600 | 7092 ms, 221248 tris | crash (stack overflow) | 689 ms, 139744 tris (in 216 / op 328 / out 160) | 606 ms, 137744 tris | 3598735.61 / 3598735.56 |
| cutters-50-100k | intersect | 138600 | 5423 ms, 164544 tris | n/a | 554 ms, 83040 tris (in 206 / op 293 / out 59) | 529 ms, 81040 tris | 241264.39 / 241264.44 |
| unionall-200 | unionall | 2400 | 669 ms, 7302 tris | n/a | 91 ms, 4734 tris | 74 ms, 4734 tris | 8996806.52 / 8996806.46 |
| unionall-kitbash-138k | unionall | 138720 | 3286 ms, 123154 tris | n/a | 924 ms, 111694 tris (in 453 / op 379 / out 111) | 1084 ms, 103362 tris | 24641455.34 / 24641455.31 |
| unionall-kitbash-348k | unionall | 348096 | 7766 ms, 286658 tris | n/a | 2742 ms, 267760 tris (in 1453 / op 856 / out 444) | 2700 ms, 253854 tris | 24642877.50 / 24642877.52 |
